# -*- coding: utf-8 -*-
'''MCP 服务（Python 版）：契约到工具、确认单状态机、确认页、各工具实现、stdio 端到端。'''

import json
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'pyapp'))

from core import capabilities
from samples import p33_mysql_exec as mysqlexec  # noqa: E402
import p30_mcp as mcp  # noqa: E402


@pytest.fixture()
def tool():
    instance = mcp.CapabilityTool()
    yield instance
    instance.close()


def _profile(profile_id='p1', name='本地', **extra):
    item = {'id': profile_id, 'name': name, 'host': '127.0.0.1', 'port': 3306,
            'user': 'u', 'database': 'd', 'sslMode': 'auto'}
    item.update(extra)
    return item


@pytest.fixture()
def fake_profile(monkeypatch):
    monkeypatch.setattr(mcp, '_profiles', lambda: [_profile()])
    monkeypatch.setattr(mcp.CapabilityTool, '_probe', lambda self, profile_id: None)


# ---------------------------------------------------------------- 契约 → 工具


def test_mcp_entries_only_mcp_channel():
    names = [entry['action']['name'] for entry in mcp.mcp_entries()]
    assert 'rename_plan' in names
    assert 'sqlfill_exec_confirm' in names
    # requiresUi 的动作不能进 mcp 通道，弹框是桌面专属
    assert 'rename_collect' not in names
    assert 'rename_apply' not in names
    for entry in mcp.mcp_entries():
        assert 'mcp' in entry['action']['channels']
        assert entry['action'].get('requiresUi') is not True


def test_tool_schema_comes_from_contract():
    entry = next(item for item in mcp.mcp_entries() if item['action']['name'] == 'sqlfill_exec_confirm')
    tool = mcp.tool_of(entry)
    assert tool.name == 'sqlfill_exec_confirm'
    assert tool.input_schema == entry['action']['parameters']
    assert tool.description == entry['action']['description']
    # 注解取自 step，不靠每个工具手填
    assert tool.annotations.read_only_hint is False
    assert tool.annotations.destructive_hint is True
    assert tool.annotations.open_world_hint is False


def test_readonly_step_marks_readonly():
    entry = next(item for item in mcp.mcp_entries() if item['action']['name'] == 'sqlfill_scan')
    tool = mcp.tool_of(entry)
    assert tool.annotations.read_only_hint is True
    assert tool.annotations.destructive_hint is False


def test_only_capabilities_filter():
    entries = mcp.mcp_entries(only_caps=['json2csv'])
    assert [entry['action']['name'] for entry in entries] == ['json2csv_convert']


def test_dispatch_unknown_tool(tool):
    result = tool.dispatch('nope_tool', {})
    assert result['ok'] is False
    assert result['code'] == 'HANDLER_ERROR'


# ---------------------------------------------------------------- 确认单


def test_confirm_store_lifecycle():
    store = mcp.ConfirmStore()
    created = store.create(sql='SELECT 1', target={'profile': 'p1'}, kind='read', keyword='select')
    record = created['record']
    assert store.inspect(record['id'])['ok']
    assert store.inspect(record['id'], 'wrong-token')['reason'] == 'bad_token'
    # 没批准之前不能消费
    assert store.consume(record['id'], 'SELECT 1', {'profile': 'p1'})['reason'] == 'pending'
    assert store.decide(record['id'], record['token'], 'approve')['ok']
    assert store.consume(record['id'], 'SELECT 1', {'profile': 'p1'})['ok']


def test_confirm_store_replay_blocked():
    store = mcp.ConfirmStore()
    record = store.create(sql='SELECT 1', target={'profile': 'p1'})['record']
    store.decide(record['id'], record['token'], 'approve')
    assert store.consume(record['id'], 'SELECT 1', {'profile': 'p1'})['ok']
    again = store.consume(record['id'], 'SELECT 1', {'profile': 'p1'})
    assert again['ok'] is False
    assert again['reason'] == 'used'


def test_confirm_store_fingerprint_mismatch():
    store = mcp.ConfirmStore()
    record = store.create(sql='SELECT 1', target={'profile': 'p1'})['record']
    store.decide(record['id'], record['token'], 'approve')
    mismatch = store.consume(record['id'], 'SELECT 2', {'profile': 'p1'})
    assert mismatch['reason'] == 'mismatch'
    # 作废之后连原语句也执行不了
    assert store.consume(record['id'], 'SELECT 1', {'profile': 'p1'})['reason'] == 'mismatch'


def test_confirm_store_denied_and_expired():
    store = mcp.ConfirmStore()
    record = store.create(sql='DELETE FROM t', target={'profile': 'p1'})['record']
    store.decide(record['id'], record['token'], 'deny')
    assert store.consume(record['id'], 'DELETE FROM t', {'profile': 'p1'})['reason'] == 'denied'

    expired = mcp.ConfirmStore(ttl_ms=1000)
    stale = expired.create(sql='SELECT 1', target={'profile': 'p1'})['record']
    stale['expiresAt'] = int(time.time() * 1000) - 10
    assert expired.inspect(stale['id'])['record']['status'] == 'expired'


def test_confirm_store_max_pending():
    store = mcp.ConfirmStore(max_pending=1)
    assert store.create(sql='SELECT 1', target={'profile': 'p1'})['ok']
    assert store.create(sql='SELECT 2', target={'profile': 'p1'})['reason'] == 'too_many'


# ---------------------------------------------------------------- 确认页


def test_confirm_page_renders_sql_and_write_warning(tool):
    created = tool.store.create(
        sql='DELETE FROM sys_user WHERE id = 1',
        target={'profile': 'p1'},
        connection={'host': '10.0.0.8', 'port': 3306, 'user': 'deploy', 'database': 'ruoyicloud'},
        kind='write',
        keyword='delete',
        purpose='清理测试数据',
        profileLabel='巡检库',
    )
    url = tool.confirm_server.url_for(created['record'])
    assert url.startswith('http://127.0.0.1:')
    html = urllib.request.urlopen(url, timeout=5).read().decode('utf-8')
    assert 'DELETE FROM sys_user' in html
    assert '写操作' in html
    assert '无法在 PyFlow 里回滚' in html
    assert 'deploy@10.0.0.8:3306/ruoyicloud' in html


def test_confirm_page_approve_then_replay(tool):
    record = tool.store.create(sql='SELECT 1', target={'profile': 'p1'}, kind='read', keyword='select')['record']
    url = tool.confirm_server.url_for(record)
    token = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)['t'][0]
    body = urllib.parse.urlencode({'token': token, 'decision': 'approve'}).encode()
    page = urllib.request.urlopen(urllib.request.Request(url.split('?')[0], data=body), timeout=5).read().decode('utf-8')
    assert '已批准' in page
    assert tool.store.inspect(record['id'])['record']['status'] == 'approved'


def test_confirm_page_bad_token_rejected(tool):
    record = tool.store.create(sql='SELECT 1', target={'profile': 'p1'})['record']
    tool.confirm_server.ensure()
    bad = f'http://127.0.0.1:{tool.confirm_server.port}/c/{record["id"]}?t=nope'
    with pytest.raises(urllib.error.HTTPError) as caught:
        urllib.request.urlopen(bad, timeout=5).read()
    assert caught.value.code == 404


# ---------------------------------------------------------------- 执行工具


def test_exec_confirm_needs_confirm_first(tool, fake_profile):
    first = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1', 'purpose': '冒烟'})
    assert first['code'] == 'NEED_CONFIRM'
    assert first['kind'] == 'read'
    assert first['keyword'] == 'select'
    assert first['confirmUrl'].startswith('http://127.0.0.1:')
    assert first['target'] == 'u@127.0.0.1:3306/d'
    assert first['expiresInSec'] > 0


def test_exec_confirm_denied(tool, fake_profile):
    first = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1'})
    token = tool.store.inspect(first['confirmId'])['record']['token']
    tool.store.decide(first['confirmId'], token, 'deny')
    second = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1', 'confirmId': first['confirmId']})
    assert second['code'] == 'CONFIRM_DENIED'


def test_exec_confirm_runs_after_approve(tool, fake_profile, monkeypatch):
    captured = {}

    def fake_execute(payload):
        captured.update(payload)
        return {'ok': True, 'kind': 'read', 'keyword': 'select',
                'columns': [{'name': 'one'}], 'rows': [[1]], 'rowCount': 1,
                'truncated': False, 'affectedRows': 0, 'applied': False, 'elapsedMs': 5}

    monkeypatch.setattr(mysqlexec, 'execute', fake_execute)
    first = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1 AS one'})
    token = tool.store.inspect(first['confirmId'])['record']['token']
    tool.store.decide(first['confirmId'], token, 'approve')
    second = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1 AS one', 'confirmId': first['confirmId']})
    assert second['ok'] is True
    assert second['columns'] == ['one']
    assert second['rows'] == [[1]]
    assert captured['profileId'] == 'p1'
    assert captured['confirmWrite'] is True


def test_exec_confirm_unknown_profile(tool, monkeypatch):
    monkeypatch.setattr(mcp, '_profiles', lambda: [_profile('p1', '本地')])
    result = tool.sqlfill_exec_confirm({'profile': '不存在', 'sql': 'SELECT 1'})
    assert result['code'] == 'PROFILE_NOT_FOUND'


def test_exec_confirm_requires_valid_connection(tool):
    result = tool.sqlfill_exec_confirm({'connection': {'host': '', 'user': 'u'}, 'sql': 'SELECT 1'})
    assert result['code'] == 'INVALID_CONNECTION'


def test_exec_confirm_rejects_multi_statement(tool, fake_profile):
    result = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': 'SELECT 1; SELECT 2'})
    assert result['code'] == 'MULTI_STATEMENT'


def test_exec_confirm_rejects_empty_sql(tool, fake_profile):
    result = tool.sqlfill_exec_confirm({'profile': 'p1', 'sql': '   '})
    assert result['code'] == 'EMPTY_SQL'


def test_exec_confirm_profile_and_connection_exclusive(tool, fake_profile):
    result = tool.sqlfill_exec_confirm({
        'profile': 'p1',
        'connection': {'host': '127.0.0.1', 'user': 'u'},
        'sql': 'SELECT 1',
    })
    assert result['code'] == 'INVALID_CONNECTION'


def test_summarize_caps_payload():
    rows = [[f'value-{index}-' + 'x' * 80 for index in range(6)] for _ in range(40)]
    body = mcp._summarize({
        'columns': [{'name': f'col{i}'} for i in range(6)],
        'rows': rows, 'rowCount': 40, 'truncated': False,
        'affectedRows': 0, 'applied': False, 'elapsedMs': 1,
    })
    assert len(json.dumps(body, ensure_ascii=False)) <= mcp.SUMMARY_CHARS
    assert body['rowsOmitted'] > 0
    assert body['columns'] == [f'col{i}' for i in range(6)]


# ---------------------------------------------------------------- JSON → CSV


def test_json2csv_basic():
    out = mcp._json_to_csv('[{"a":1,"b":"x,y"}]')
    assert out['ok'] is True
    assert out['csv'] == 'a,b\r\n1,"x,y"'
    assert out['columns'] == ['a', 'b']


def test_json2csv_aligns_missing_fields_and_nested():
    out = mcp._json_to_csv('[{"a":1},{"b":{"c":2}}]')
    assert out['columns'] == ['a', 'b']
    assert out['csv'].split('\r\n')[2] == ',"{""c"":2}"'


def test_json2csv_errors():
    assert mcp._json_to_csv('')['errors'][0]['code'] == 'EMPTY'
    assert mcp._json_to_csv('{oops')['errors'][0]['code'] == 'INVALID_JSON'
    assert mcp._json_to_csv('[]')['errors'][0]['code'] == 'EMPTY_ARRAY'
    assert mcp._json_to_csv('null')['errors'][0]['code'] == 'EMPTY'


def test_json2csv_scalar_array():
    out = mcp._json_to_csv('[1,2,3]')
    assert out['columns'] == ['value']
    assert out['csv'] == 'value\r\n1\r\n2\r\n3'


def test_json2csv_delimiter_guard(tool):
    bad = tool.json2csv_convert({'json': '[{"a":1}]', 'delimiter': '|'})
    assert bad['code'] == 'INVALID_INPUT'
    good = tool.json2csv_convert({'json': '[{"a":1,"b":2}]', 'delimiter': ';'})
    assert good['ok'] is True
    assert good['csv'].split('\r\n')[0] == 'a;b'


# ---------------------------------------------------------------- 重命名预览


def test_rename_plan_preview(tool, tmp_path):
    first = tmp_path / 'alpha.txt'
    second = tmp_path / 'beta.txt'
    first.write_text('a')
    second.write_text('b')
    out = tool.rename_plan({'paths': [str(first), str(second)], 'template': '{seq:2}-{name}'})
    assert out['ok'] is True
    assert out['changed'] == 2
    assert [item['targetName'] for item in out['entries']] == ['01-alpha.txt', '02-beta.txt']
    # MCP 侧只预览，不回 planId，免得模型拿它去别处执行
    assert 'planId' not in out


def test_rename_plan_reports_conflict(tool, tmp_path):
    exists = tmp_path / 'a.txt'
    exists.write_text('a')
    out = tool.rename_plan({'paths': [str(exists), str(tmp_path / 'missing.txt')], 'template': '{name}'})
    assert out['ok'] is False
    assert out['code'] == 'PLAN_FAILED'
    assert any('不存在' in error['message'] for error in out['errors'])


def test_rename_plan_requires_paths(tool):
    assert tool.rename_plan({})['code'] == 'INVALID_INPUT'
    assert tool.rename_plan({'paths': []})['code'] == 'INVALID_INPUT'


# ---------------------------------------------------------------- 解析桥


@pytest.mark.skipif(not mcp._node_bin(), reason='本机没有 node')
def test_bridge_scan_and_render():
    scanned = mcp.call_sqlfill_bridge('scan', {'mode': 'mybatis', 'sql': 'SELECT * FROM t WHERE a = #{a}'})
    assert scanned['ok'] is True
    assert [param['name'] for param in scanned['params']] == ['a']

    rendered = mcp.call_sqlfill_bridge('render', {
        'mode': 'mybatis',
        'sql': 'SELECT * FROM t WHERE id = #{id}',
        'values': {'id': {'type': 'number', 'value': '7'}},
    })
    assert rendered['ok'] is True
    assert rendered['sql'] == 'SELECT * FROM t WHERE id = 7'


@pytest.mark.skipif(not mcp._node_bin(), reason='本机没有 node')
def test_bridge_accepts_whole_mapper_statement():
    """真实用法是整条 <select> 贴进来；桥要剥壳，返回可执行 SQL 与对回原文的行号。"""
    mapper = """<select id="pageQuery" resultType="map">
  select * from t_user
  <where>
    <if test="id != null">and id = #{id}</if>
  </where>
  order by id
</select>"""
    scanned = mcp.call_sqlfill_bridge('scan', {'mode': 'mybatis', 'sql': mapper})
    assert scanned['ok'] is True
    assert scanned['statement'] == 'select'
    assert [param['name'] for param in scanned['params']] == ['id']
    assert scanned['conditions'][0]['line'] == 4

    rendered = mcp.call_sqlfill_bridge('render', {
        'mode': 'mybatis',
        'sql': mapper,
        'values': {'id': {'type': 'number', 'value': '42'}},
    })
    assert rendered['ok'] is True
    assert rendered['statement'] == 'select'
    assert '<' not in rendered['sql']
    assert rendered['sql'].startswith('select * from t_user')
    assert rendered['sql'].rstrip().endswith('order by id')
    assert 'id = 42' in rendered['sql']

    multi = mcp.call_sqlfill_bridge('scan', {
        'mode': 'mybatis',
        'sql': '<select id="a">select 1</select><select id="b">select 2</select>',
    })
    assert multi['ok'] is False
    assert multi['errors'][0]['code'] == 'MULTI_STATEMENT'


def test_bridge_reports_missing_script(monkeypatch):
    monkeypatch.setattr(mcp, '_bridge_path', lambda: '')
    out = mcp.call_sqlfill_bridge('scan', {})
    assert out['code'] == 'BRIDGE_MISSING'


# ---------------------------------------------------------------- stdio 端到端


def test_stdio_handshake_list_and_call():
    import asyncio

    from mcp import ClientSession, StdioServerParameters
    from mcp.client.stdio import stdio_client

    async def run():
        params = StdioServerParameters(command=sys.executable, args=[str(ROOT / 'pyapp' / 'p30_mcp.py')], cwd=str(ROOT))
        async with stdio_client(params) as (read, write):
            async with ClientSession(read, write) as session:
                info = await session.initialize()
                assert info.server_info.name == 'pyflow-capabilities'
                listed = await session.list_tools()
                names = [item.name for item in listed.tools]
                assert 'sqlfill_exec_confirm' in names
                assert 'rename_plan' in names
                result = await session.call_tool('json2csv_convert', {'json': '[{"a":1}]'})
                payload = json.loads(result.content[0].text)
                assert payload['ok'] is True
                assert payload['csv'].startswith('a')
                unknown = await session.call_tool('nope_tool', {})
                assert json.loads(unknown.content[0].text)['code'] == 'UNKNOWN_TOOL'
                assert unknown.is_error is True

    asyncio.run(run())

def test_selftest_reports_contract_and_tools(capsys):
    mcp.selftest()
    payload = json.loads(capsys.readouterr().out.strip())
    assert payload['ok'] is True
    assert payload['contractVersion'] == capabilities.CONTRACT_VERSION
    assert 'sqlfill_exec_confirm' in payload['tools']
    assert 'rename_plan' in payload['tools']
    assert isinstance(payload['bridge'], bool)
