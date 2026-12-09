import sqlite3

import pytest

import p11_ai_settings as ai_settings
import p22_mysql_exec as mysql_exec


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    # 连接配置与 AI 设置的主密钥都指到临时目录，别碰真实的 ~/.pyflow
    monkeypatch.setattr(mysql_exec, 'DB_PATH', str(tmp_path / 'sqlfill.sqlite3'))
    monkeypatch.setattr(ai_settings, 'DB_PATH', str(tmp_path / 'settings.sqlite3'))
    monkeypatch.setattr(ai_settings, 'KEY_PATH', str(tmp_path / 'settings.key'))


# ---------------------------------------------------------------- 语句判定


def test_classify_read_and_write():
    assert mysql_exec.classify('SELECT 1') == {'kind': 'read', 'keyword': 'select', 'statements': 1}
    assert mysql_exec.classify('  show tables ')['kind'] == 'read'
    assert mysql_exec.classify('update t set a = 1')['kind'] == 'write'
    assert mysql_exec.classify('INSERT INTO t VALUES (1)')['kind'] == 'write'
    assert mysql_exec.classify('create table t (id int)')['kind'] == 'write'


def test_classify_ignores_strings_comments_and_counts_statements():
    assert mysql_exec.classify("SELECT * FROM t WHERE a = 'x;y' -- tail;z")['statements'] == 1
    assert mysql_exec.classify("/* a; b */ SELECT ';'")['statements'] == 1
    assert mysql_exec.classify('SELECT 1; SELECT 2')['statements'] == 2
    assert mysql_exec.classify('SELECT 1;')['statements'] == 1
    assert mysql_exec.classify('   -- only comment\n')['statements'] == 0


def test_classify_with_cte_by_body():
    assert mysql_exec.classify('WITH x AS (SELECT 1) SELECT * FROM x')['kind'] == 'read'
    assert mysql_exec.classify('WITH x AS (SELECT 1) DELETE FROM t')['kind'] == 'write'


# ---------------------------------------------------------------- 执行前拦截不连库


def test_execute_rejects_multiple_statements_without_connecting():
    result = mysql_exec.execute({'sql': 'SELECT 1; SELECT 2'})
    assert result['ok'] is False and result['errorCode'] == 'MULTI_STATEMENT'


def test_execute_rejects_empty_sql():
    assert mysql_exec.execute({'sql': '  '})['errorCode'] == 'EMPTY_SQL'


def test_write_requires_confirm_before_connecting():
    result = mysql_exec.execute({'sql': 'UPDATE t SET a = 1'})
    assert result['ok'] is False and result['needConfirm'] is True
    assert result['keyword'] == 'update'


# ---------------------------------------------------------------- 连接配置


def test_profile_roundtrip_encrypts_password():
    saved = mysql_exec.save_profile({'host': '127.0.0.1', 'port': 3306, 'user': 'root', 'password': 'p@ss'})
    assert saved['ok'] and saved['id']
    listed = mysql_exec.list_profiles()
    assert listed['ok'] and len(listed['profiles']) == 1
    profile = listed['profiles'][0]
    assert profile['hasPassword'] is True
    assert 'password' not in profile
    assert profile['name'] == 'root@127.0.0.1:3306'
    with sqlite3.connect(mysql_exec.DB_PATH) as db:
        sealed = db.execute('SELECT password FROM mysql_conns WHERE id = ?', (saved['id'],)).fetchone()[0]
    assert sealed.startswith('v1:')
    assert 'p@ss' not in sealed


def test_empty_password_keeps_has_password_false():
    saved = mysql_exec.save_profile({'host': 'db.local', 'port': '3306', 'user': 'app', 'password': ''})
    profile = mysql_exec.list_profiles()['profiles'][0]
    assert saved['ok'] and profile['hasPassword'] is False


def test_keep_password_reuses_old_ciphertext():
    saved = mysql_exec.save_profile({'host': 'h', 'user': 'u', 'password': 'first'})
    with sqlite3.connect(mysql_exec.DB_PATH) as db:
        before = db.execute('SELECT password FROM mysql_conns WHERE id = ?', (saved['id'],)).fetchone()[0]
    again = mysql_exec.save_profile({'id': saved['id'], 'host': 'h2', 'user': 'u', 'password': '', 'keepPassword': True})
    assert again['ok']
    with sqlite3.connect(mysql_exec.DB_PATH) as db:
        after = db.execute('SELECT password FROM mysql_conns WHERE id = ?', (saved['id'],)).fetchone()[0]
    assert after == before


def test_invalid_profile_inputs_are_rejected():
    assert mysql_exec.save_profile({'host': '', 'user': 'u'})['ok'] is False
    assert mysql_exec.save_profile({'host': 'a b', 'user': 'u'})['ok'] is False
    assert mysql_exec.save_profile({'host': 'h', 'user': 'u', 'port': 'abc'})['ok'] is False
    assert mysql_exec.save_profile({'host': 'h', 'user': 'u', 'port': 70000})['ok'] is False
    assert mysql_exec.save_profile({'host': 'h' * 300, 'user': 'u'})['ok'] is False
    assert mysql_exec.save_profile('bad')['ok'] is False


def test_delete_profile_reports_missing():
    saved = mysql_exec.save_profile({'host': 'h', 'user': 'u'})
    assert mysql_exec.delete_profile(saved['id'])['ok']
    assert mysql_exec.delete_profile(saved['id'])['ok'] is False
    assert mysql_exec.delete_profile('missing')['ok'] is False


# ---------------------------------------------------------------- 解密后连接（不真连）


class _FakeCursor:
    description = None
    rowcount = 0

    def __init__(self, rows=()):
        self.rows = list(rows)
        self.sql = ''

    def execute(self, sql):
        self.sql = sql

    def fetchone(self):
        return self.rows[0] if self.rows else ('8.0.36',)

    def fetchmany(self, size):
        return self.rows[:size]

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class _FakeConn:
    def __init__(self, cursor):
        self._cursor = cursor

    def cursor(self):
        return self._cursor

    def commit(self):
        self.mysql_exec_committed = True

    def close(self):
        pass


def test_saved_password_is_decrypted_for_connection(monkeypatch):
    captured = {}

    def fake_connect(conn):
        captured.update(conn)
        return _FakeConn(_FakeCursor([('8.0.36',)]))

    monkeypatch.setattr(mysql_exec, '_connect_mysql', fake_connect)
    saved = mysql_exec.save_profile({'host': 'h', 'user': 'u', 'password': 'secret'})
    result = mysql_exec.test({'profileId': saved['id']})
    assert result['ok'] and result['serverVersion'] == '8.0.36'
    assert captured['password'] == 'secret'


def test_test_connection_reports_connect_error(monkeypatch):
    def boom(conn):
        raise mysql_exec.SqlExecError('CONNECT', '连不上 MySQL：主机/端口不对，或服务没开（2003）')

    monkeypatch.setattr(mysql_exec, '_connect_mysql', boom)
    result = mysql_exec.test({'host': 'h', 'user': 'u', 'password': 'x'})
    assert result['ok'] is False and '2003' in result['error']


def test_execute_truncates_rows_and_marks_flag(monkeypatch):
    class _Cursored(_FakeCursor):
        description = [('id',), ('name',)]

    monkeypatch.setattr(mysql_exec, 'MAX_ROWS', 3)
    cursor = _Cursored([[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd']])
    monkeypatch.setattr(mysql_exec, '_connect_mysql', lambda conn: _FakeConn(cursor))
    result = mysql_exec.execute({'sql': 'SELECT id, name FROM t', 'host': 'h', 'user': 'u'})
    assert result['ok'] and result['truncated'] is True
    assert result['rows'] == [[1, 'a'], [2, 'b'], [3, 'c']]
    assert result['columns'] == [{'name': 'id'}, {'name': 'name'}]


def test_cell_normalizes_types():
    import datetime
    import decimal

    assert mysql_exec._cell(None) is None
    assert mysql_exec._cell(decimal.Decimal('12.30')) == '12.30'
    assert mysql_exec._cell(datetime.datetime(2026, 12, 9, 8, 30, 0)) == '2026-12-09 08:30:00'
    assert mysql_exec._cell(b'\x00\x01') == '<binary 2B>'
    assert mysql_exec._cell('x' * 3000).endswith('…')
    assert mysql_exec._cell('x' * 3000).startswith('x' * mysql_exec.MAX_CELL_CHARS)


# ---------------------------------------------------------------- SSL 选项


def test_ssl_modes_map_to_driver_kwargs():
    import os

    assert mysql_exec._ssl_kwargs({'sslMode': 'auto'}) == {}
    ca = mysql_exec._certifi_ca()
    assert ca and os.path.exists(ca)
    require = mysql_exec._ssl_kwargs({'sslMode': 'require', 'sslCa': ''})
    assert require['ssl_ca'] == ca and require['ssl_verify_cert'] is False
    verify = mysql_exec._ssl_kwargs({'sslMode': 'verify', 'sslCa': ca})
    assert verify['ssl_ca'] == ca
    assert verify['ssl_verify_cert'] is True and verify['ssl_verify_identity'] is False
    with pytest.raises(mysql_exec.SqlExecError) as hit:
        mysql_exec._ssl_kwargs({'sslMode': 'verify', 'sslCa': r'Z:\nope\nope.pem'})
    assert hit.value.code == 'INVALID'


def test_invalid_ssl_input_rejected():
    assert mysql_exec.save_profile({'host': 'h', 'user': 'u', 'sslMode': 'tls1.2'})['ok'] is False
    assert mysql_exec.save_profile({'host': 'h', 'user': 'u', 'sslCa': r'Z:\nope\nope.pem'})['ok'] is False


def test_friendly_explains_tls_failure():
    # pymysql 把 TLS 失败也塞进 2003，不能一句“连不上”糊过去
    certificate = Exception(2003, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self-signed')
    assert '证书校验失败' in mysql_exec._friendly(certificate)
    handshake = Exception(2003, "Can't connect (ssl routines: wrong version number)")
    assert mysql_exec._friendly(handshake).startswith('TLS 握手失败')


def test_ssl_fields_roundtrip_in_profile():
    saved = mysql_exec.save_profile({'host': 'h', 'user': 'u', 'sslMode': 'verify', 'sslCa': ''})
    profile = mysql_exec.list_profiles()['profiles'][0]
    assert saved['ok'] and profile['sslMode'] == 'verify' and profile['sslCa'] == ''


def test_old_table_gets_ssl_columns(tmp_path, monkeypatch):
    path = tmp_path / 'old.sqlite3'
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE mysql_conns (id TEXT PRIMARY KEY, name TEXT, host TEXT, port INTEGER,'
                   ' user TEXT, password TEXT, database TEXT, created_at INTEGER, updated_at INTEGER)')
        db.execute("INSERT INTO mysql_conns VALUES('x', 'n', 'h', 3306, 'u', '', 'db', 1, 1)")
    monkeypatch.setattr(mysql_exec, 'DB_PATH', str(path))
    result = mysql_exec.list_profiles()
    assert result['ok']
    profile = result['profiles'][0]
    assert profile['id'] == 'x' and profile['sslMode'] == 'auto' and profile['sslCa'] == ''


# ---------------------------------------------------------------- use 回显


class _UseCursor(_FakeCursor):
    def fetchone(self):
        if 'DATABASE()' in self.sql.upper():
            return ('demo_db',)
        return ('8.0.36',)


def test_use_returns_current_database(monkeypatch):
    cursor = _UseCursor()
    monkeypatch.setattr(mysql_exec, '_connect_mysql', lambda conn: _FakeConn(cursor))
    result = mysql_exec.execute({'sql': 'USE demo_db', 'host': 'h', 'user': 'u', 'confirmWrite': True})
    assert result['ok'] and result['currentDatabase'] == 'demo_db'
    plain = mysql_exec.execute({'sql': 'SELECT 1', 'host': 'h', 'user': 'u'})
    assert plain['ok'] and 'currentDatabase' not in plain
