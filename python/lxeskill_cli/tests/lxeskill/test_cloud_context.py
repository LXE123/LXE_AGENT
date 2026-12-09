from copy import deepcopy
import json
import os
import subprocess
import sys

import pytest
from lxeskill import cli, cloud_context as cloud
from shared.infra import cloud_client as transport
from test_cloud_status import CONTEXT, server


def test_context_does_not_require_mabang_or_initialize_business_state(monkeypatch, capsys):
    def forbidden(*args):
        pytest.fail('unexpected business initialization')
    for name in ('activate_project_workspace', 'setup_logging', 'load_catalog'):
        monkeypatch.setattr(cli, name, forbidden)
    monkeypatch.setenv('HTTP_PROXY', 'http://127.0.0.1:1')
    monkeypatch.setenv('LXE_DATA_SERVER_API_KEY', 'unused-secret')
    context = deepcopy(CONTEXT)
    context['permission']['grants']['server_capabilities'] = []
    with server({cloud.CONTEXT_PATH: (200, context, {})}) as (url, calls):
        assert cli.main(['cloud-context', '--server', url]) == 0
    output = json.loads(capsys.readouterr().out)
    assert output['command'] == 'cloud-context' and output['protocol_version'] == '1'
    assert output['data']['device_context'] == context
    assert len(calls) == 1
    assert calls[0][1]['X-Lxe-Client'] == 'cli'
    assert not {'authorization', 'cookie', 'proxy-authorization'} & {h.lower() for h in calls[0][1]}


def test_actual_isolated_cli_process_does_not_create_database(tmp_path):
    env = {k: v for k, v in os.environ.items() if k.upper() in {'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP', 'HOME', 'USERPROFILE'}}
    with server({cloud.CONTEXT_PATH: (200, CONTEXT, {})}) as (url, calls):
        result = subprocess.run([sys.executable, '-I', '-B', '-X', 'utf8', '-m', 'lxeskill', 'cloud-context', '--server', url],
            env=env, cwd=tmp_path, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)['data']['device_context'] == CONTEXT
    assert len(calls) == 1 and not list(tmp_path.iterdir())


@pytest.mark.parametrize('status', [401, 403, 404, 503, 302])
def test_http_failure_preserves_actual_status_and_redacts_without_retry(status):
    body = {'detail': {'code': 'fixture_denied', 'message': 'actual upstream response', 'token': 'fixture-secret'}}
    with server({cloud.CONTEXT_PATH: (status, body, {'Location': '/do-not-follow'})}) as (url, calls):
        result, code = cloud.run_cloud_context(['--server', url])
    assert code == 4 and result['error']['http_status'] == status
    assert result['error']['code'] == 'fixture_denied'
    assert 'actual upstream response' in result['error']['message']
    assert 'fixture-secret' not in str(result) and len(calls) == 1


@pytest.mark.parametrize('version', [0, 12])
def test_profileless_device_preserves_explicit_grants(version, monkeypatch):
    context = deepcopy(CONTEXT)
    context['permission'].update(profile=None, assignment_version=version)
    context['permission']['grants'] = dict.fromkeys(['skill_types','desktop_features','server_capabilities','erp_actions'], [])
    assert cloud.validate_device_context(context) == context
    expected_grants = {
        'skill_types': ['temu_operations'], 'desktop_features': ['erp_dashboard'],
        'server_capabilities': ['mabang_read'], 'erp_actions': ['purchase_import'],
    }
    context['permission']['grants'] = deepcopy(expected_grants)
    response = transport.CloudResponse(200, 1, context, json_valid=True, truncated=False)
    monkeypatch.setattr(cloud, 'query_device_context', lambda server, *, timeout: response)
    result, code = cloud.run_cloud_context(['--server', 'http://localhost'])
    assert code == 0
    assert result['data']['device_context']['permission'] == {
        'profile': None, 'assignment_version': version, 'grants': expected_grants,
    }


@pytest.mark.parametrize('count', [64, 65, 256])
def test_preserves_skill_type_grants(count):
    context = deepcopy(CONTEXT)
    skill_types = [f'type_{i:03d}' for i in range(1, count + 1)]
    context['permission']['grants']['skill_types'] = skill_types
    assert cloud.validate_device_context(context)['permission']['grants']['skill_types'] == skill_types


@pytest.mark.parametrize(('key', 'limit'), [
    ('skill_types', 256), ('desktop_features', 64), ('server_capabilities', 64), ('erp_actions', 64),
])
def test_rejects_oversized_grants(key, limit):
    context = deepcopy(CONTEXT)
    context['permission']['grants'][key] = [f'type_{i + 1:03d}' for i in range(limit + 1)]
    with pytest.raises(ValueError, match=f'{key} must be an array with at most {limit} entries'):
        cloud.validate_device_context(context)


@pytest.mark.parametrize('change', [
    lambda p: p.update(assignment_version=0),
    lambda p: p.update(assignment_version=None),
    lambda p: p.pop('assignment_version'),
    lambda p: p['profile'].update(revision=0),
    lambda p: p['profile'].update(revision=None),
    lambda p: p['profile'].pop('revision'),
])
def test_profile_accepts_optional_versions(change):
    context = deepcopy(CONTEXT)
    change(context['permission'])
    assert cloud.validate_device_context(context) == context


@pytest.mark.parametrize('change', [
    lambda c: c.update(response_schema='unknown'),
    lambda c: c['permission']['grants'].update(skill_types=['*', 'amazon_fba']),
    lambda c: c['permission']['grants'].update(skill_types=['a', 'a']),
    lambda c: c['device'].update(wireguard_ip='not-an-ip'),
])
def test_rejects_invalid_response(change):
    context=deepcopy(CONTEXT);change(context)
    with server({cloud.CONTEXT_PATH: (200, context, {})}) as (url, calls):
        result, code = cloud.run_cloud_context(['--server', url])
    assert code == 4 and result['error']['code'] == 'cloud_invalid_response'
    assert len(calls) == 1


@pytest.mark.parametrize('value', [True, -1, '1', 1.5])
def test_rejects_invalid_versions(value):
    context = deepcopy(CONTEXT)
    context['permission']['assignment_version'] = value
    with pytest.raises(ValueError, match='assignment version'):
        cloud.validate_device_context(context)
    context = deepcopy(CONTEXT)
    context['permission']['profile']['revision'] = value
    with pytest.raises(ValueError, match='profile revision'):
        cloud.validate_device_context(context)


def catalog_entry(type_id="default", **changes):
    return dict(id=type_id, name_zh="类型", name_en="Type", description="", sort_order=-1) | changes


@pytest.mark.parametrize('catalog', [None, [], [catalog_entry(name_zh=' 类型 ')], [catalog_entry(f'skill_{i}') for i in range(256)]])
def test_optional_skill_type_catalog(catalog):
    context = deepcopy(CONTEXT)
    assert 'skill_type_catalog' not in context['permission']
    assert cloud.validate_device_context(context) == context
    context['permission']['skill_type_catalog'] = catalog
    assert cloud.validate_device_context(context) == context


@pytest.mark.parametrize('catalog', [
    '*', ['default'], [catalog_entry(), catalog_entry()], [catalog_entry(f'skill_{i}') for i in range(257)],
    [catalog_entry('*')], [catalog_entry('a-b')], [catalog_entry(' default ')], [catalog_entry('a' * 65)],
    [catalog_entry(name_zh=' ')], [catalog_entry(name_en=4)], [catalog_entry(name_zh='x' * 129)],
    [catalog_entry(description=None)], [catalog_entry(sort_order=True)], [catalog_entry(sort_order=1.5)],
])
def test_rejects_invalid_skill_type_catalog(catalog):
    context = deepcopy(CONTEXT)
    context['permission']['skill_type_catalog'] = catalog
    with pytest.raises(ValueError, match='skill_type_catalog'):
        cloud.validate_device_context(context)


def test_read_limit_and_timeout_configuration(monkeypatch):
    original=transport.CloudClient
    def small(url, **kwargs):
        assert kwargs['timeout'] == 10
        return original(url, timeout=10, max_response_bytes=64)
    monkeypatch.setattr(cloud, 'CloudClient', small)
    with server({cloud.CONTEXT_PATH: (200, CONTEXT, {})}) as (url, _):
        result, code = cloud.run_cloud_context(['--server',url])
    assert code == 4 and '[truncated]' in result['error']['message']


def test_help_and_invalid_url_without_requests(monkeypatch):
    monkeypatch.delenv('LXE_DATA_SERVER_URL', raising=False)
    assert cloud.run_cloud_context(['--help'])[1] == 0
    assert cloud.run_cloud_context([])[1] == 2
    assert cloud.run_cloud_context(['--server', 'http://user:secret@localhost'])[1] == 2


@pytest.mark.parametrize("kind", ["feishu_user", "account_user", "managed_device", "system_administrator"])
def test_principal_address_contract(kind):
    context = deepcopy(CONTEXT)
    account = kind in ("feishu_user", "account_user")
    context["device"].update(kind=kind, wireguard_ip="" if account else "fd00::1")
    assert cloud.validate_device_context(context) == context
    for invalid in (None, 42, " ", "bad", "10.88.0.1" if account else ""):
        context["device"]["wireguard_ip"] = invalid
        with pytest.raises(ValueError):
            cloud.validate_device_context(context)
