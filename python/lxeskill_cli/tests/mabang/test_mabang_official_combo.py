from __future__ import annotations
import asyncio
import copy
import json
from decimal import Decimal
from pathlib import Path
import aiohttp
import pytest
from services.mabang import official_api as http
from services.mabang.amazon.fba import combo_sku as combo
from services.mabang.amazon.fba import store_msku_actual_inventory as inv
FIXTURE = json.loads((Path(__file__).parent / 'fixtures/official_combo_contract.json').read_text())

def combo_page(sku='C', page=1, total=1, records=None):
    return {'code': 200, 'data': {'page': str(page), 'rowsPerPage': '20', 'total': total, 'data': records if records is not None else [{'comboSku': sku, 'comboProductDetail': [{'stockSku': 'S', 'quantity': 2}]}]}}

def test_real_combo_fixture_and_empty_result(monkeypatch):

    async def post(endpoint, body, **kw):
        return copy.deepcopy(FIXTURE['combo' if body['comboSkuList'] == ['HSP022'] else 'empty'])
    monkeypatch.setattr(combo, 'post_json', post)
    result = asyncio.run(combo.fetch_combo_sku_map(['HSP022', ' HSP022 ', '']))
    assert len(result) == 1
    assert len(result['HSP022'].components) == 8
    assert all((x.quantity == Decimal(1) for x in result['HSP022'].components))
    with pytest.raises(http.OfficialApiError, match='未找到精确匹配'):
        asyncio.run(combo.fetch_combo_sku_map(['missing']))

def test_unknown_local_sku_does_not_exclude_verified_duplicate_msku():
    found = inv.StoreMskuRow('normal', '', 'A', 'U', '', remark='原备注')
    normal = inv.StoreMskuRow('normal', '', 'A', 'S', '')
    rows, missing = inv.calculate_inventory_rows([found, normal], combo_map={}, stock_quantities={'S': Decimal(100)}, unverified_local_skus={found.local_sku: "SKU类型未核验"})
    assert rows[0].actual_inventory is None
    assert rows[1].actual_inventory == 100
    assert '原备注' in rows[0].remark and 'SKU类型未核验' in rows[0].remark
    assert missing == []
    assert inv.split_inventory_rows(rows).no_inventory_rows == [rows[0]]


def test_only_found_rows_do_not_query_warehouse_or_enter_replenishment(monkeypatch, tmp_path):
    from services.mabang.amazon.fba.source_verification import annotate_source
    from mabang_test_helpers import _xlsx_bytes
    path = tmp_path/'202609071111-shop_店铺MSKU数据.xlsx'
    path.write_bytes(_xlsx_bytes([{'MSKU': 'Amazon.Found.A', 'ASIN': 'A', '本地SKU': 'S'}], columns=list(inv.SOURCE_COLUMNS)))
    from services.mabang.amazon.fba.sku_catalog import SkuCatalogSnapshot, LocalSkuDefinition
    annotate_source(path, SkuCatalogSnapshot('shop', '10', 'shopId', (LocalSkuDefinition('S', None),)), requested_store_name='shop')
    async def unexpected(*args, **kwargs):
        pytest.fail('Unverified rows must not query stock or combo details')
    monkeypatch.setattr(combo, 'post_json', unexpected)
    monkeypatch.setattr(inv, 'search_warehouse_stock', unexpected)
    result = asyncio.run(inv.export_store_msku_actual_inventory('shop', input_dir=tmp_path, output_dir=tmp_path/'out'))
    assert result.missing_warehouse_inventory_msku_row_count == 1
    from services.mabang.amazon.fba.store_msku_replenishment import load_inventory_rows
    assert load_inventory_rows(result.shenzhen_warehouse_inventory_report_xlsx_path) == []


def test_combo_paginates_and_exact_matches(monkeypatch):
    calls = []

    async def post(endpoint, body, **kw):
        page = body['page']
        calls.append(page)
        assert body['showCost'] == 0 and body['rowsPerPage'] == 20
        records = [{'comboSku': f'C-{i}'} for i in range(20)] if page == 1 else combo_page()['data']['data']
        return combo_page(page=page, total=21, records=records)
    monkeypatch.setattr(combo, 'post_json', post)
    assert list(asyncio.run(combo.fetch_combo_sku_map(['C']))) == ['C']
    assert calls == [1, 2]

@pytest.mark.parametrize('details', [[], None, [{'stockSku': 'S', 'quantity': 0}], [{'stockSku': 'S', 'quantity': -1}], [{'stockSku': 'S', 'quantity': 'NaN'}], [{'stockSku': 'S', 'quantity': 'Infinity'}], [{'stockSku': 'S', 'quantity': 'invalid'}], [{'stockSku': '', 'quantity': 1}], [{'stockSku': 'S', 'quantity': 1}, {'stockSku': ' S ', 'quantity': 2}]])
def test_invalid_components(monkeypatch, details):

    async def post(*a, **kw):
        p = combo_page()
        p['data']['data'][0]['comboProductDetail'] = details
        return p
    monkeypatch.setattr(combo, 'post_json', post)
    with pytest.raises(http.OfficialApiError):
        asyncio.run(combo.fetch_combo_sku_map(['C']))

@pytest.mark.parametrize('case', ['missing', 'count', 'repeat', 'changed', 'conflict'])
def test_combo_invalid_pages(monkeypatch, case):

    async def post(endpoint, body, **kw):
        page = body['page']
        if case == 'missing':
            return {'code': 200, 'data': []}
        if case == 'count':
            return combo_page(total=3)
        if case == 'conflict':
            records = combo_page()['data']['data']
            other = copy.deepcopy(records[0])
            other['comboProductDetail'][0]['quantity'] = 3
            return combo_page(total=2, records=records + [other])
        records = [{'comboSku': f'other-{i}'} for i in range(20)]
        return combo_page(page=page, total=40 if page == 1 or case == 'repeat' else 41, records=records)
    monkeypatch.setattr(combo, 'post_json', post)
    with pytest.raises(http.OfficialApiError):
        asyncio.run(combo.fetch_combo_sku_map(['C']))

def test_bounded_workers_cancel_on_failure(monkeypatch):

    async def scenario(fail=False):
        active = peak = cancelled = started = 0
        ready = asyncio.Event()

        async def fetch(skus, *, allow_missing):
            nonlocal active, peak, cancelled, started
            active += 1
            started += 1
            peak = max(peak, active)
            if active == 4:
                ready.set()
            try:
                await ready.wait()
                if fail and skus[0] == '0':
                    raise http.OfficialApiError('SKU=0', 'real failure')
                await asyncio.sleep(0.01 if not fail else 60)
                return {sku: combo.ComboSku(sku, (combo.ComboComponent('S', Decimal(1)),)) for sku in skus}
            except asyncio.CancelledError:
                cancelled += 1
                raise
            finally:
                active -= 1
        monkeypatch.setattr(combo, '_fetch_combo_batch', fetch)
        if fail:
            with pytest.raises(http.OfficialApiError, match='real failure'):
                await combo.fetch_combo_sku_map([str(i) for i in range(81)])
            assert cancelled == 3 and started == 4
        else:
            assert len(await combo.fetch_combo_sku_map([str(i) for i in range(81)])) == 81
        assert peak == 4 and active == 0
    asyncio.run(scenario())
    asyncio.run(scenario(True))

class Response:

    def __init__(self, status=200, payload=None, raw=None, headers=None):
        self.status = status
        self.payload = payload
        self.raw = raw
        self.headers = headers or {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        pass

    async def text(self):
        return self.raw if self.raw is not None else json.dumps(self.payload)

class Session:

    def __init__(self, responses):
        self.responses = iter(responses)
        self.calls = []

    def post(self, url, **kwargs):
        self.calls.append((url, kwargs))
        result = next(self.responses)
        if isinstance(result, Exception):
            raise result
        return result

@pytest.fixture
def transport(monkeypatch):
    monkeypatch.setenv('LXE_DATA_SERVER_URL', 'http://data.test/')
    monkeypatch.setenv('LXE_DATA_SERVER_API_KEY', 'data-secret')
    monkeypatch.setenv('LXE_ERP_API_KEY', 'erp-secret')
    sleeps = []

    async def sleep(delay):
        sleeps.append(delay)
    monkeypatch.setattr(http.asyncio, 'sleep', sleep)

    def setup(responses):
        session = Session(responses)
        class Client:
            def __init__(self, base, *, timeout, max_response_bytes):
                assert timeout == 60 and max_response_bytes is None
                self.base = base
            async def __aenter__(self): return self
            async def __aexit__(self, *args): pass
            async def request_json(self, method, path, *, json_body=None):
                from shared.infra.cloud_client import CloudResponse, CloudConnectionError
                try:
                    response = session.post(self.base + path, json=json_body)
                except aiohttp.ClientError as exc:
                    raise CloudConnectionError(exc, 0, retryable=isinstance(exc, aiohttp.ClientConnectionError)) from exc
                raw = await response.text()
                try: payload = json.loads(raw)
                except ValueError: payload = raw
                return CloudResponse(response.status, 0, payload, True, False, response.headers)
        monkeypatch.setattr(http, 'AsyncCloudClient', Client)
        return (session, sleeps)
    return setup

def test_transport_auth_and_retries(transport):
    session, sleeps = transport([Response(502, raw='gateway unavailable'), Response(503, raw='gateway unavailable'), Response(payload={'code': 200, 'data': {}})])
    assert asyncio.run(http.post_json('shops/list', {}, context='shop'))['code'] == 200
    assert sleeps == [1, 2] and len(session.calls) == 3
    url, kw = session.calls[0]
    assert url == 'http://data.test/api/v1/data-sources/mabang/shops/list'
    assert kw == {'json': {}}

@pytest.mark.parametrize('status,payload', [(401, {'detail': 'denied'}), (403, {}), (422, {}), (502, {'detail': {'upstream': {'code': 500, 'message': 'real business failure'}}}), (200, {'code': 500, 'message': 'failed'}), (200, [])])
def test_transport_no_retry_and_actual_error(transport, status, payload):
    session, sleeps = transport([Response(status, payload)])
    with pytest.raises(http.OfficialApiError, match=f'HTTP {status}') as exc:
        asyncio.run(http.post_json('combo-skus/search', {}, context='SKU=C page=2'))
    assert 'SKU=C page=2' in str(exc.value) and len(session.calls) == 1 and (sleeps == [])
    if status == 502:
        assert 'real business failure' in str(exc.value)

def test_transport_exceptions_and_redaction(transport):
    session, sleeps = transport([aiohttp.ClientConnectionError('reset data-secret')] * 3)
    with pytest.raises(http.OfficialApiError, match='ClientConnectionError: reset') as exc:
        asyncio.run(http.post_json('shops/list', {}, context='shop'))
    assert 'data-secret' not in str(exc.value) and sleeps == [1, 2]
    session, _ = transport([Response(500, {'detail': {'upstream': {'message': 'actual failure', 'token': 'unknown-secret', 'body': 'data-secret erp-secret ' + 'X' * 8000}}})])
    with pytest.raises(http.OfficialApiError) as exc:
        asyncio.run(http.post_json('shops/list', {}, context='shop'))
    text = str(exc.value)
    assert 'actual failure' in text and '[truncated' in text
    assert all((secret not in text for secret in ('data-secret', 'erp-secret', 'unknown-secret')))

def test_snapshot_failure_blocks_warehouse_and_cookie_retry_is_local(monkeypatch, tmp_path):
    from mabang_test_helpers import _xlsx_bytes
    from services.mabang.amazon.fba.source_verification import annotate_source, SourceVerificationError
    from services.mabang.amazon.fba.sku_catalog import LocalSkuDefinition, SkuCatalogSnapshot
    path = tmp_path/'202609050900-shop_店铺MSKU数据.xlsx'
    path.write_bytes(_xlsx_bytes([{'MSKU': 'M', 'ASIN': 'A', '本地SKU': 'C'}], columns=list(inv.SOURCE_COLUMNS)))
    annotate_source(path, SkuCatalogSnapshot('shop', '10', 'shopId', (LocalSkuDefinition('C', 2, (combo.ComboComponent('S', Decimal(2)),)),)), requested_store_name='shop')
    calls = []
    async def forbidden(*a, **kw):
        pytest.fail('Inventory must not query Listing or product catalogs again')
    async def search(skus):
        assert skus == ['S']
        calls.append('warehouse')
        if len(calls) == 1:
            raise inv.StoreMskuActualInventoryAuthError('expired cookie')
        return '', 'synthetic-search-token'
    async def refresh(**kw):
        calls.append('refresh')
    async def download(**kw):
        return Path('stock.xlsx')
    monkeypatch.setattr(combo, 'post_json', forbidden)
    monkeypatch.setattr(inv, 'search_warehouse_stock', search)
    monkeypatch.setattr(inv, 'refresh_mabang_auth', refresh)
    monkeypatch.setattr(inv, 'download_warehouse_stock_xlsx', download)
    monkeypatch.setattr(inv, 'parse_stock_inventory_xlsx', lambda *a: {'S': Decimal(10)})
    result = asyncio.run(inv.export_store_msku_actual_inventory('shop', input_dir=tmp_path, output_dir=tmp_path/'out'))
    assert calls == ['warehouse', 'refresh', 'warehouse']
    report = Path(result.shenzhen_warehouse_inventory_report_xlsx_path)
    original = report.read_bytes()
    calls.clear()
    def failure(*a, **kw):
        raise SourceVerificationError('snapshot changed')
    monkeypatch.setattr(inv, 'load_verified_source', failure)
    with pytest.raises(SourceVerificationError):
        asyncio.run(inv.export_store_msku_actual_inventory('shop', input_dir=tmp_path, output_dir=tmp_path/'out'))
    assert calls == [] and report.read_bytes() == original


def test_missing_server_does_not_call_network(monkeypatch, transport):
    session, _ = transport([])
    monkeypatch.delenv('LXE_DATA_SERVER_URL')
    with pytest.raises(http.OfficialApiError, match='未配置'):
        asyncio.run(http.post_json('shops/list', {}, context='shop'))
    assert session.calls == []


def test_native_transport_needs_no_desktop_credential(monkeypatch, transport):
    session, _ = transport([Response(payload={'code': 200, 'data': {}})])
    monkeypatch.delenv('LXE_DATA_SERVER_API_KEY')
    monkeypatch.delenv('LXE_ERP_API_KEY')
    assert asyncio.run(http.post_json('shops/list', {}, context='shop'))['code'] == 200
    assert session.calls[0][1] == {'json': {}}  # Wire headers are verified in test_cloud_business_transport.


def test_quoted_secret_with_spaces_is_fully_redacted():
    assert 'long secret' not in http.diagnostic('password="long secret"; actual error')
    assert 'actual error' in http.diagnostic('password="long secret"; actual error')
    assert 'upstream-key' not in http.diagnostic({'appkey': 'upstream-key', 'message': 'actual error'})
