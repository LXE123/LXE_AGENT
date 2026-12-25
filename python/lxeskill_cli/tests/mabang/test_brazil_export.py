import asyncio
import io
import json
import os
from pathlib import Path
import re
from unittest.mock import AsyncMock
import pytest
from openpyxl import Workbook
from services.mabang.auth import MabangAuthContext
from services.mabang.auth_constants import MABANG_MEMCACHE_COOKIE_NAME, PRIVATE_HOST, PRIVATE_AMZ_HOST
from services.mabang.brazil_overseas import workflow, parsing, workbooks, client
from services.mabang.brazil_overseas.contracts import ALLOCATION_EXPORT_FIELDS
from services.mabang.brazil_overseas.errors import BrazilError, diagnostic
from shared.filesystem import path_exists, read_bytes

FIXTURES = Path(__file__).parent/'fixtures/brazil'
INVENTORY='inventory_sales_snapshot'
PENDING='allocation_pending_default_3m'
SIGNED='allocation_signed_before_3m'


def paged(total,page=1,size=20):
    start = (page-1)*size+1 if total else 0
    end = min(page*size,total)
    pages = max(1,(total+size-1)//size)
    return f'每页 {size} 条 共 {total} 条 当前显示第 {start}-{end} 条 {page}/{pages} 页'


def listing(total=2,page=1):
    ids=range((page-1)*20+1,min(page*20,total)+1)
    return {'success':True,'pageHtml':paged(total,page),'message':''.join(f'<input name="allot[]" value="{i}" data-code="TEST-{i}">' for i in ids)}


def xlsx(rows,headers=None):
    stream=io.BytesIO();wb=Workbook();ws=wb.active
    headers=headers or sorted(workbooks.INVENTORY_HEADERS)
    ws.append(headers)
    for row in rows:ws.append([row.get(h,'') for h in headers])
    wb.save(stream);wb.close();return stream.getvalue()


def test_captured_pagination_and_id_code_mapping():
    for name,total in [('pending',7),('signed',15)]:
        payload=json.loads((FIXTURES/(name+'.json')).read_text(encoding="utf-8"))
        assert parsing.pagination(payload,page=1,size=20).total==total
        records=parsing.allocation_records(payload)
        assert len(records)==total and records['100001']=='TEST-BATCH-001'
    payload=json.loads((FIXTURES/'inventory-pages.json').read_text(encoding="utf-8"))
    assert parsing.pagination(payload,page=1,size=50).total==2334


@pytest.mark.parametrize('payload',[{}, {'pageHtml':False}, {'pageHtml':'没有数据'}, {'pageHtml':paged(30,2)}])
def test_unknown_or_wrong_page_fails(payload):
    with pytest.raises(BrazilError):parsing.pagination(payload,page=1,size=20)


def test_same_page_duplicate_link_is_one_record():
    d=listing();d['message']*=2
    assert len(parsing.allocation_records(d))==2


@pytest.mark.parametrize('params',[{}, {'reports':[]}, {'reports':['no']}, {'reports':[{}]}, {'reports':[INVENTORY],'warehouse':'other'}])
def test_invalid_params(params):
    with pytest.raises(BrazilError):workflow.normalize({'params':params})


def test_reports_deduplicate_without_changing_order():
    assert workflow.normalize({'params':{'reports':[PENDING,INVENTORY,PENDING]}})==[PENDING,INVENTORY]


def setup_client(monkeypatch,tmp_path):
    fake=type('Fake',(),{})()
    fake.diagnostic=diagnostic
    fake.allocation_search=AsyncMock(side_effect=lambda kind,page: listing(23,page))
    fake.allocation_download=AsyncMock(return_value=b'original-xls')
    fake.inventory_search=AsyncMock(return_value={'searchToken':'current-search','message':'<ul><a class="shopStock" data-id="1">SKU</a><li class="warehouseIds" data-id="1072376">巴西海外仓</li></ul>'})
    fake.inventory_page=AsyncMock(return_value={'pageHtml':paged(1,1,50)})
    fake.inventory_download=AsyncMock(return_value=b'original-xlsx')
    monkeypatch.setattr(workflow,'get_auth_context',AsyncMock(return_value=MabangAuthContext('test','test',{},'', '')))
    monkeypatch.setattr(workflow,'BrazilClient',lambda context:fake)
    monkeypatch.setattr(workflow,'dataset_dir',lambda dataset, *parts: (tmp_path/'artifacts').joinpath(*parts))
    monkeypatch.setenv('LXE_DATA_ROOT',str(tmp_path/'state'))
    monkeypatch.setattr(workflow,'validate',lambda body,report,**kw:dict(row_count=5,headers=['header'],sheet_names=['Sheet1'],extension='xlsx' if report==INVENTORY else 'xls'))
    return fake


def test_multi_page_raw_delivery(monkeypatch,tmp_path):
    fake=setup_client(monkeypatch,tmp_path)
    result=workflow.run({'params':{'reports':[PENDING]}})
    assert result['success'] and len(result['artifacts'])==2
    assert result['tasks'][0]['exported_document_count']==23
    assert result['tasks'][0]['row_count']==10 # not document count
    assert [len(c.args[0]) for c in fake.allocation_download.call_args_list]==[20,3]
    assert all(Path(a['path']).read_bytes()==b'original-xls' for a in result['artifacts'])


def test_inventory_workbook_published_at_long_display_path(monkeypatch, long_dir):
    fake = setup_client(monkeypatch, long_dir)
    monkeypatch.setattr(workflow, "validate", workbooks.validate)
    body = xlsx([{"库存SKU编号": "SKU", "仓库": "巴西海外仓"}])
    fake.inventory_download.return_value = body
    result = workflow.run({"params": {"reports": [INVENTORY]}})
    assert result["success"], result
    fake.inventory_download.assert_awaited_once_with(search_token="current-search")
    assert "current-search" not in json.dumps(result)
    artifact, = result["artifacts"]
    folder = Path(artifact["path"]).parent
    digest = workflow.account_digest("test")
    assert folder.parent == long_dir / "artifacts" / digest[:12]
    assert re.fullmatch("[0-9a-f]{12}", folder.name)
    assert re.fullmatch("[0-9a-f]{64}", digest)
    assert path_exists(long_dir / "state/db/lxeskill/mabang" / f"warehouse-{digest}.lock")
    assert read_bytes(artifact["path"]) == body and artifact["row_count"] == 1


@pytest.mark.parametrize('failure',['duplicate','early_empty','total_changed','wrong_page','download','validation','budget'])
def test_later_failure_retains_only_validated_files(monkeypatch,tmp_path,failure):
    fake=setup_client(monkeypatch,tmp_path)
    page2=listing(23,2)
    if failure=='duplicate':page2['message']=listing(3)['message']
    if failure=='early_empty':page2['message']=''
    if failure=='total_changed':page2['pageHtml']=paged(24,2)
    if failure=='wrong_page':page2=listing(23,1)
    fake.allocation_search.side_effect=[listing(23),page2]
    if failure=='download':fake.allocation_download.side_effect=[b'original-xls',BrazilError('download_failed','actual failure')]
    if failure=='validation':
        monkeypatch.setattr(workflow,'validate',__import__('unittest.mock',fromlist=['Mock']).Mock(side_effect=[dict(row_count=5,headers=['header'],sheet_names=['Sheet1'],extension='xls'),BrazilError('coverage_mismatch','actual mismatch')]))
    if failure=='budget':monkeypatch.setattr(workflow,'MAX_PAGES',1)
    result=workflow.run({'params':{'reports':[PENDING,SIGNED]}})
    assert result['success'] is False and result['status']=='partial_success'
    assert len(result['artifacts'])==1 and result['tasks'][1]['status']=='not_run'
    assert result['tasks'][0]['remaining_document_count']==3
    if failure == 'validation':
        rejected, = Path(result['artifacts'][0]['path']).parent.glob('.rejected-*.bin')
        assert re.fullmatch(rf'\.rejected-{PENDING}-[0-9a-f]{{12}}\.bin', rejected.name)


def test_zero_records_no_fake_file(monkeypatch,tmp_path):
    fake=setup_client(monkeypatch,tmp_path);fake.allocation_search.side_effect=None
    fake.allocation_search.return_value=listing(0)
    result=workflow.run({'params':{'reports':[PENDING]}})
    assert result['success'] and result['artifacts']==[]
    fake.allocation_download.assert_not_called()


def test_inventory_total_change_not_published(monkeypatch,tmp_path):
    fake=setup_client(monkeypatch,tmp_path)
    fake.inventory_page.side_effect=[{'pageHtml':paged(1,1,50)},{'pageHtml':paged(2,1,50)}]
    result=workflow.run({'params':{'reports':[INVENTORY]}})
    assert result['error']['code']=='total_changed' and not result['artifacts']


def test_nonempty_inventory_without_search_token_stops_before_download(monkeypatch, tmp_path):
    fake = setup_client(monkeypatch, tmp_path)
    del fake.inventory_search.return_value['searchToken']
    # Exercise the real download guard, replacing only the HTTP transport.
    real, session = http_client(monkeypatch, [])
    fake.inventory_download = real.inventory_download
    result = workflow.run({'params': {'reports': [INVENTORY]}})
    assert not result['success'] and result['error']['code'] == 'invalid_search_token'
    assert result['tasks'][0]['status'] == 'failed' and not result['artifacts']
    session.get.assert_not_called()
    assert not any(p.is_file() for p in (tmp_path / 'artifacts').rglob('*'))


def test_empty_inventory_does_not_require_token_or_download(monkeypatch, tmp_path):
    fake = setup_client(monkeypatch, tmp_path)
    fake.inventory_search.return_value = {'message': ''}
    fake.inventory_page.return_value = {'pageHtml': paged(0, size=50)}
    result = workflow.run({'params': {'reports': [INVENTORY]}})
    assert result['success'] and not result['artifacts']
    fake.inventory_download.assert_not_awaited()


def test_real_xlsx_parser_warehouse_total_sample_and_bytes(tmp_path):
    row={'库存SKU编号':'SKU','仓库':'巴西海外仓','仓位库存':-1,'可用库存量':0,'销量(7)':'1/2'}
    body=xlsx([row]);meta=workbooks.validate(body,INVENTORY,expected_total=1,sample_skus={'SKU'})
    assert meta['row_count']==1
    path=tmp_path/'original.xlsx';workbooks.publish(path,body);assert path.read_bytes()==body
    for kwargs in [dict(expected_total=2),dict(expected_total=1,sample_skus={'other'})]:
        with pytest.raises(BrazilError):workbooks.validate(body,INVENTORY,**kwargs)
    row['仓库']='other'
    with pytest.raises(BrazilError,match='非巴西'):workbooks.validate(xlsx([row]),INVENTORY,expected_total=1)


def test_missing_headers_and_invalid_file():
    with pytest.raises(BrazilError):workbooks.validate(xlsx([],['库存SKU编号']),INVENTORY,expected_total=0)
    with pytest.raises(BrazilError):workbooks.validate(b'<html>actual login error</html>',INVENTORY,expected_total=1)


def test_redact_before_truncate():
    text=diagnostic('x'*1990+' secret-value https://upload.mabangerp.com/a?sign=secret-value password=hidden',('secret-value',))
    assert 'secret-value' not in text and 'hidden' not in text and 'truncated' in text


def test_atomic_publish_failure_leaves_no_file(monkeypatch,tmp_path):
    monkeypatch.setattr(os,'replace',lambda *args: (_ for _ in ()).throw(OSError('disk failed')))
    with pytest.raises(OSError):workbooks.publish(tmp_path/'a.xls',b'bytes')
    assert not list(tmp_path.iterdir())


def allocation_xlsx(*, warehouse='巴西海外仓', merge=True):
    stream = io.BytesIO()
    wb = Workbook()
    ws = wb.active
    headers = [name for name, _ in ALLOCATION_EXPORT_FIELDS]
    ws.append(headers)
    for row in [{'批次编号': 'TEST-1', '目标仓库': warehouse, '库存SKU': 'A'}, {'库存SKU': 'B'}]:
        ws.append([row.get(h) for h in headers])
    if merge:
        for name in ['批次编号', '目标仓库']:
            col = headers.index(name) + 1
            ws.merge_cells(start_row=2, end_row=3, start_column=col, end_column=col)
    wb.save(stream)
    wb.close()
    return stream.getvalue()


@pytest.mark.parametrize('kind', [PENDING, SIGNED])
def test_allocation_xlsx_keeps_original_bytes_and_counts_detail_rows(monkeypatch, tmp_path, kind):
    fake = setup_client(monkeypatch, tmp_path)
    monkeypatch.setattr(workflow, 'validate', workbooks.validate)
    fake.allocation_search.side_effect = lambda kind, page: listing(1, page)
    body = allocation_xlsx()
    fake.allocation_download.return_value = body
    result = workflow.run({'params': {'reports': [kind]}})
    assert result['success'], result['error']['code']
    artifact, = result['artifacts']
    assert artifact['row_count'] == 2 and artifact['warehouses'] == ['巴西海外仓']
    assert result['tasks'][0]['exported_document_count'] == 1
    path = Path(artifact['path'])
    assert path.suffix == '.xlsx' and path.read_bytes() == body


@pytest.mark.parametrize('options,codes,error', [
    ({'warehouse': 'other'}, {'TEST-1'}, 'warehouse_mismatch'),
    ({'merge': False}, {'TEST-1'}, 'warehouse_mismatch'),
    ({}, {'TEST-2'}, 'coverage_mismatch'),
])
def test_allocation_xlsx_rejects_wrong_or_unmerged_data(options, codes, error):
    with pytest.raises(BrazilError) as exc:
        workbooks.validate(allocation_xlsx(**options), PENDING, expected_codes=codes)
    assert exc.value.code == error


@pytest.mark.parametrize('bad_mini_tail',[False,True])
def test_real_biff_parser_preserves_merged_group_semantics(bad_mini_tail):
    from brazil_xls_fixture import synthetic_xls
    headers=[name for name,_ in ALLOCATION_EXPORT_FIELDS]
    a=dict.fromkeys(headers,0);a.update({'批次编号':'TEST-1','目标仓库':'巴西海外仓','库存SKU':'SKU-A'})
    b=dict(a);b.update({'批次编号':None,'目标仓库':None,'库存SKU':'SKU-A','调拨数量':-3})
    body=synthetic_xls(headers,[[r[h] for h in headers] for r in [a,b]],merges=[(1,3,0,1),(1,3,14,15)],bad_mini_tail=bad_mini_tail)
    meta=workbooks.validate(body,PENDING,expected_codes={'TEST-1'})
    assert meta['row_count']==2 and bool(meta['validation_notices'])==bad_mini_tail
    with pytest.raises(BrazilError):workbooks.validate(body,PENDING,expected_codes={'TEST-1','missing'})


def test_cyclic_ole_stays_invalid():
    from brazil_xls_fixture import synthetic_xls
    body=synthetic_xls(['header'],[['text']],bad_mini_tail=True,cycle=True)
    with pytest.raises(Exception):workbooks.read_workbook(body,'xls')


class Response:
    def __init__(self,status,body):self.status=status;self.body=body;self.content=self
    async def __aenter__(self):return self
    async def __aexit__(self,*args):return False
    async def iter_chunked(self,size):yield self.body


def http_client(monkeypatch,responses):
    from unittest.mock import Mock
    def send(*args,**kwargs):
        response=responses.pop(0)
        if isinstance(response,Exception):raise response
        return response
    session=Mock();session.post.side_effect=send;session.get.side_effect=send
    monkeypatch.setattr(client,'erp_http_session',session);monkeypatch.setattr(client,'external_http_session',session)
    monkeypatch.setattr(client.asyncio,'sleep',AsyncMock())
    context=MabangAuthContext('test','test',{'.mabangerp.com':[{'name':'PHPSESSID','value':'secret-value','domain':'.mabangerp.com'}]},'token-secret','')
    return client.BrazilClient(context),session


def test_inventory_export_forwards_search_token_as_query_parameter(monkeypatch):
    token = 'current+/&=?token'
    c, session = http_client(monkeypatch, [Response(200, b'original-xlsx')])
    assert asyncio.run(c.inventory_download(search_token=token)) == b'original-xlsx'
    args, kwargs = session.get.call_args
    assert args == (client.AMZ + '/index.php?mod=warehouse.doexportwarehousestock',)
    assert kwargs['params'] == {'flag': '1', 'showRmbColumn': '0', 'searchToken': token}
    assert not kwargs['allow_redirects']


@pytest.mark.parametrize('token', [None, '', '  ', 123])
def test_invalid_inventory_token_stops_before_export(monkeypatch, token):
    c, session = http_client(monkeypatch, [])
    with pytest.raises(BrazilError, match='searchToken'):
        asyncio.run(c.inventory_download(search_token=token))
    session.get.assert_not_called()


def test_inventory_download_redacts_token_and_preserves_server_error(monkeypatch):
    c, session = http_client(monkeypatch, [Response(403, b'actual denied for current-secret')])
    with pytest.raises(BrazilError, match='actual denied') as error:
        asyncio.run(c.inventory_download(search_token='current-secret'))
    assert 'current-secret' not in str(error.value)
    session.get.assert_called_once()


@pytest.mark.parametrize('status,code',[(401,'login_required'),(403,'forbidden'),(429,'rate_limited'),(302,'http_error'),(500,'http_error')])
def test_http_error_actual_diagnostic_and_no_retry(monkeypatch,status,code):
    c,session=http_client(monkeypatch,[Response(status,b'actual denied token=secret-value')])
    with pytest.raises(BrazilError) as e:asyncio.run(c.allocation_search(PENDING,1))
    assert e.value.code==code and 'actual denied' in str(e.value) and 'secret-value' not in str(e.value)
    assert session.post.call_count==1


def test_only_queries_retry_network_timeout(monkeypatch):
    c,session=http_client(monkeypatch,[TimeoutError('actual timeout')]*3)
    with pytest.raises(BrazilError,match='actual timeout'):asyncio.run(c.allocation_search(PENDING,1))
    assert session.post.call_count==3
    c,session=http_client(monkeypatch,[TimeoutError('submit timeout')]);c.memcache='present'
    with pytest.raises(BrazilError) as e:asyncio.run(c.allocation_download(['1']))
    assert e.value.code=='submission_unknown' and session.post.call_count==1


def test_non_json_is_diagnostic(monkeypatch):
    c,_=http_client(monkeypatch,[Response(200,b'<html>actual maintenance</html>')])
    with pytest.raises(BrazilError,match='actual maintenance'):asyncio.run(c.inventory_search())


def test_download_does_not_forward_auth_and_is_not_retried(monkeypatch):
    c,s=http_client(monkeypatch,[Response(200,b'{"success":true,"gourl":"https://upload.mabangerp.com/file?sign=secret-value"}'),TimeoutError('download timeout')]);c.memcache='present'
    with pytest.raises(BrazilError) as e:asyncio.run(c.allocation_download(['1']))
    assert e.value.code=='download_failed' and s.get.call_count==1
    assert s.get.call_args.kwargs['headers']=={} and s.get.call_args.kwargs['allow_redirects'] is False


def test_unapproved_url_not_fetched(monkeypatch):
    c,s=http_client(monkeypatch,[Response(200,b'{"success":true,"gourl":"https://example.com/?sign=secret-value"}')]);c.memcache='present'
    with pytest.raises(BrazilError):asyncio.run(c.allocation_download(['1']))
    s.get.assert_not_called()


def test_missing_auth_is_restored_before_export(monkeypatch, tmp_path):
    from services.mabang import auth
    from browser_auth_service.client import BrowserAuthClientError
    fake = setup_client(monkeypatch, tmp_path)
    context = MabangAuthContext('test', 'file', {
        PRIVATE_HOST: [{'name': MABANG_MEMCACHE_COOKIE_NAME, 'value': 'fresh', 'expires': -1}],
    }, '', '')
    read = AsyncMock(side_effect=[BrowserAuthClientError('state expired'), context])
    ensure = AsyncMock()
    monkeypatch.setattr(auth, '_read_auth_context', read)
    monkeypatch.setattr(auth, '_ensure_mabang_auth', ensure)
    monkeypatch.setattr(auth.mabang_settings, 'MABANG_ACCOUNT', 'test')
    monkeypatch.setattr(workflow, 'get_auth_context', auth.get_auth_context)
    original_search = fake.allocation_search.side_effect
    async def search(kind, page):
        ensure.assert_awaited_once()
        assert read.await_count == 2
        return original_search(kind, page)
    fake.allocation_search.side_effect = search
    result = workflow.run({'params': {'reports': [PENDING]}})
    assert result['success']
    ensure.assert_awaited_once_with(account='test', purpose='brazil_overseas_export', require_member_cookie=True)


@pytest.mark.parametrize('restored', [True, False])
def test_allocation_recovers_member_cookie_once_before_any_submission(monkeypatch, tmp_path, restored):
    from services.mabang import auth
    fake = setup_client(monkeypatch, tmp_path)
    amz_only = MabangAuthContext('test', 'file', {
        PRIVATE_AMZ_HOST: [{'name': MABANG_MEMCACHE_COOKIE_NAME, 'value': 'other', 'expires': -1}],
    }, '', '')
    fresh = MabangAuthContext('test', 'file', {
        PRIVATE_HOST: [{'name': MABANG_MEMCACHE_COOKIE_NAME, 'value': 'fresh', 'expires': -1}],
    }, '', '')
    read = AsyncMock(side_effect=[amz_only, fresh if restored else amz_only])
    ensure = AsyncMock()
    monkeypatch.setattr(auth, '_read_auth_context', read)
    monkeypatch.setattr(auth, 'ensure_auth', ensure)
    monkeypatch.setattr(auth.mabang_settings, 'MABANG_ACCOUNT', 'test')
    monkeypatch.setattr(workflow, 'get_auth_context', auth.get_auth_context)
    fake.allocation_search.side_effect = lambda kind, page: listing(1, page)
    result = workflow.run({'params': {'reports': [PENDING]}})
    ensure.assert_awaited_once_with(account='test', require_member_cookie=True)
    assert read.await_count == 2
    if restored:
        assert result['success'], result
        fake.allocation_download.assert_awaited_once_with(['1'])
    else:
        assert result['error']['code'] == 'login_required' and not result['artifacts']
        fake.allocation_search.assert_not_awaited()
        fake.allocation_download.assert_not_awaited()


def test_auth_failure_stops_before_any_business_request(monkeypatch, tmp_path):
    from services.mabang.errors import MabangAuthUnavailableError
    fake = setup_client(monkeypatch, tmp_path)
    acquire = AsyncMock(side_effect=MabangAuthUnavailableError('stage=login actual rejection'))
    monkeypatch.setattr(workflow, 'get_auth_context', acquire)
    result = workflow.run({'params': {'reports': [PENDING]}})
    assert not result['success'] and result['artifacts'] == []
    assert result['auth_refresh_required'] is False
    assert 'stage=login actual rejection' in result['error']['message']
    acquire.assert_awaited_once()
    fake.allocation_search.assert_not_called()
    fake.allocation_download.assert_not_called()


def test_lock_is_shared_with_amazon_and_separates_accounts(monkeypatch,tmp_path):
    import subprocess,sys
    from services.mabang.export_lock import warehouse_export_lock
    from services.mabang.amazon.fba import store_msku_actual_inventory as amazon
    assert amazon.warehouse_export_lock is warehouse_export_lock
    monkeypatch.setenv('LXE_DATA_ROOT',str(tmp_path))
    with warehouse_export_lock('account-a'):
        with warehouse_export_lock('account-b'):pass
        code="from services.mabang.export_lock import warehouse_export_lock\nwith warehouse_export_lock('account-a'):pass"
        p=subprocess.run([sys.executable,'-c',code],capture_output=True,text=True)
        assert p.returncode!=0 and 'InterProcessLockTimeout' in p.stderr


def test_task_deadline_stops_and_reports(monkeypatch,tmp_path):
    fake=setup_client(monkeypatch,tmp_path)
    async def stalled(*args):await asyncio.sleep(1)
    fake.allocation_search.side_effect=stalled
    monkeypatch.setattr(workflow,'TIME_BUDGET',0.01)
    r=workflow.run({'params':{'reports':[PENDING]}})
    assert r['error']['code']=='budget_exceeded' and not r['artifacts']


def test_cli_partial_result_preserves_successful_attachments(monkeypatch,tmp_path,capsys):
    from lxeskill import cli
    from services.commands.mabang import brazil_overseas_export as adapter
    from shared.workspace import activate_external_workspace,activate_project_workspace,artifact_root
    try:
        monkeypatch.setenv('LXE_DATA_ROOT',str(tmp_path/'var'))
        activate_project_workspace()
        path=artifact_root()/'brazil.xls';path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(b'validated-in-other-tests')
        monkeypatch.setattr(adapter,'run',lambda arguments:{'success':False,'status':'partial_success','artifacts':[{'path':str(path)}],'error':{'code':'coverage_mismatch','message':'actual missing 2 batches'}})
        result=cli.main(["mabang", "brazil", "reports", "export",'--report','pending-transfers-within-3-months'])
        terminal=json.loads(capsys.readouterr().out.strip().splitlines()[-1])
        assert result!=0 and terminal['ok'] is False
        assert terminal['files']==[str(path.resolve())], terminal
        assert 'actual missing 2 batches' in terminal['error']['message']
    finally:
        monkeypatch.undo()
        activate_project_workspace()


def test_page_budget_is_shared_across_report_types(monkeypatch,tmp_path):
    fake=setup_client(monkeypatch,tmp_path)
    fake.allocation_search.side_effect=lambda kind,page:listing(1)
    monkeypatch.setattr(workflow,'MAX_PAGES',1)
    result=workflow.run({'params':{'reports':[PENDING,SIGNED]}})
    assert result['status']=='partial_success' and result['error']['code']=='budget_exceeded'
    assert fake.allocation_search.call_count==1
