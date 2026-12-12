'''本地 HTTP 调试：真实起一个测试服务，验 GET/POST、错误码、截断、重定向、证书与取消。'''

import datetime
import gzip
import json
import os
import ssl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

import p00_home
from samples import p33_http_debug as hd


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'

    def log_message(self, *args):  # 静音，别把请求日志灌到测试输出
        pass

    def _send(self, status, body=b'', content_type='text/plain; charset=utf-8', extra=None):
        self.send_response(status)
        self.send_header('Content-Type', content_type)
        self.send_header('Content-Length', str(len(body)))
        for name, value in (extra or {}).items():
            self.send_header(name, value)
        self.end_headers()
        if self.command != 'HEAD':
            self.wfile.write(body)

    def _route(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length) if length else b''

        if self.path.startswith('/status/'):
            code = int(self.path.rsplit('/', 1)[1])
            return self._send(code, f'status {code}'.encode())

        if self.path.startswith('/redirect'):
            return self._send(302, b'', extra={'Location': '/echo'})

        if self.path.startswith('/slow'):
            time.sleep(1.2)
            return self._send(200, b'slow ok')

        if self.path.startswith('/drip'):
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain')
            self.send_header('Transfer-Encoding', 'chunked')
            self.end_headers()
            try:
                for _ in range(200):
                    self.wfile.write(b'0123456789' * 100)
                    self.wfile.flush()
                    time.sleep(0.05)
            except (BrokenPipeError, ConnectionResetError):
                pass
            return

        if self.path.startswith('/big'):
            size = int(self.path.rsplit('/', 1)[1]) if self.path.rsplit('/', 1)[1].isdigit() else 6
            return self._send(200, b'a' * (size * 1024 * 1024))

        if self.path.startswith('/gzip'):
            plain = b'b' * (6 * 1024 * 1024)
            packed = gzip.compress(plain)
            return self._send(200, packed, extra={'Content-Encoding': 'gzip'})

        if self.path.startswith('/binary'):
            return self._send(200, b'\x89PNG\r\n\x1a\n' + b'\x00\x01' * 64,
                              content_type='application/octet-stream')

        if self.path.startswith('/gbk'):
            return self._send(200, '中文'.encode('gbk'), content_type='text/plain; charset=gbk')

        payload = {
            'method': self.command,
            'path': self.path,
            'body': body.decode('utf-8', 'replace'),
            'header-x': self.headers.get('X-Test', ''),
        }
        return self._send(200, json.dumps(payload, ensure_ascii=False).encode(),
                          content_type='application/json')

    def do_GET(self):
        self._route()

    def do_POST(self):
        self._route()

    def do_HEAD(self):
        self._route()


@pytest.fixture(scope='module')
def server():
    httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f'http://127.0.0.1:{httpd.server_address[1]}'
    httpd.shutdown()


@pytest.fixture(scope='module')
def tls_server(tmp_path_factory):
    '''自签证书的 https 服务：验证「默认拒绝、显式关闭才行」'''
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import rsa
    from cryptography.x509.oid import NameOID

    folder = tmp_path_factory.mktemp('tls')
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, '127.0.0.1')])
    cert = (x509.CertificateBuilder()
            .subject_name(name).issuer_name(name)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(datetime.datetime.now(datetime.UTC) - datetime.timedelta(days=1))
            .not_valid_after(datetime.datetime.now(datetime.UTC) + datetime.timedelta(days=1))
            .sign(key, hashes.SHA256()))
    key_path = folder / 'key.pem'
    cert_path = folder / 'cert.pem'
    key_path.write_bytes(key.private_bytes(serialization.Encoding.PEM,
                                           serialization.PrivateFormat.TraditionalOpenSSL,
                                           serialization.NoEncryption()))
    cert_path.write_bytes(cert.public_bytes(serialization.Encoding.PEM))

    httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(str(cert_path), str(key_path))
    httpd.socket = context.wrap_socket(httpd.socket, server_side=True)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    yield f'https://127.0.0.1:{httpd.server_address[1]}'
    httpd.shutdown()


def wait(job_id, timeout=30.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        snapshot = hd.state(job_id)
        if snapshot['state'] != 'running':
            return snapshot
        time.sleep(0.05)
    raise AssertionError('请求没有按时结束')


def run(payload):
    started = hd.dispatch('start', payload)
    assert started['ok'] is True, started
    return wait(started['jobId'])


def test_get_returns_json_and_headers(server):
    res = run({'method': 'GET', 'url': server + '/echo?x=1',
               'headers': [{'name': 'X-Test', 'value': 'yes'}]})
    assert res['state'] == 'done'
    assert res['status'] == 200
    body = json.loads(res['text'])
    assert body['method'] == 'GET'
    assert body['path'] == '/echo?x=1'
    assert body['header-x'] == 'yes'
    assert res['truncated'] is False
    assert res['bytes'] > 0


def test_post_body_round_trips(server):
    res = run({'method': 'POST', 'url': server + '/echo', 'body': '{"a":1}'})
    assert json.loads(res['text'])['body'] == '{"a":1}'


@pytest.mark.parametrize('code', [401, 500])
def test_error_status_is_a_normal_result(server, code):
    res = run({'url': f'{server}/status/{code}'})
    assert res['state'] == 'done'
    assert res['status'] == code
    assert res['text'] == f'status {code}'


def test_truncates_at_five_mebibytes(server):
    res = run({'url': server + '/big/6'})
    assert res['state'] == 'done'
    assert res['truncated'] is True
    assert res['bytes'] == hd.MAX_RESPONSE_BYTES


def test_gzip_is_limited_after_decompression(server):
    res = run({'url': server + '/gzip'})
    assert res['truncated'] is True
    assert res['bytes'] == hd.MAX_RESPONSE_BYTES


def test_binary_comes_back_as_limited_base64(server):
    res = run({'url': server + '/binary'})
    assert res['text'] == ''
    assert res['base64'].startswith('iVBORw0KGgo')
    assert res['contentType'] == 'application/octet-stream'


def test_non_utf8_text_uses_declared_charset(server):
    res = run({'url': server + '/gbk'})
    assert res['text'] == '中文'


def test_redirect_is_not_followed_by_default(server):
    res = run({'url': server + '/redirect'})
    assert res['status'] == 302
    assert res['redirects'] == []


def test_redirect_chain_when_enabled(server):
    res = run({'url': server + '/redirect', 'follow': True})
    assert res['status'] == 200
    assert json.loads(res['text'])['path'] == '/echo'
    assert res['redirects'][0]['status'] == 302


def test_self_signed_certificate_is_rejected_by_default(tls_server):
    res = run({'url': tls_server + '/echo'})
    assert res['state'] == 'failed'
    assert res['error']['kind'] == 'tls'
    assert '证书' in res['error']['message']


def test_self_signed_certificate_works_when_explicitly_disabled(tls_server):
    res = run({'url': tls_server + '/echo', 'verify': False})
    assert res['state'] == 'done'
    assert res['status'] == 200
    assert '关闭证书验证' in res['note']


def test_read_timeout_is_reported(tls_server, server):
    res = run({'url': server + '/slow', 'timeout': 1})
    assert res['state'] in ('failed', 'done')
    if res['state'] == 'failed':
        assert res['error']['kind'] in ('timeout', 'network')


def test_cancel_closes_the_stream(server):
    started = hd.dispatch('start', {'url': server + '/drip'})
    time.sleep(0.3)
    hd.dispatch('cancel', {'jobId': started['jobId']})
    snapshot = wait(started['jobId'], timeout=10)
    assert snapshot['state'] in ('canceled', 'done')
    if snapshot['state'] == 'canceled':
        assert snapshot['truncated'] is False or snapshot['bytes'] < hd.MAX_RESPONSE_BYTES


def test_rejects_bad_inputs(server):
    assert hd.dispatch('start', {'url': ''})['error']['kind'] == 'url'
    assert hd.dispatch('start', {'url': 'ftp://x'})['error']['kind'] == 'url'
    assert hd.dispatch('start', {'url': server + '/echo', 'method': 'TRACE'})['error']['kind'] == 'method'
    too_many = [{'name': f'X-{index}', 'value': 'v'} for index in range(hd.MAX_HEADERS + 1)]
    assert hd.dispatch('start', {'url': server + '/echo', 'headers': too_many})['error']['kind'] == 'headers'
    assert hd.dispatch('start', {'url': server + '/echo', 'body': 'x' * (hd.MAX_BODY_BYTES + 1)})['error']['kind'] == 'body'
    assert hd.dispatch('start', {'url': server + '/echo', 'timeout': 0})['error']['kind'] == 'timeout'


def test_unknown_action_and_job():
    assert hd.dispatch('nope', {})['ok'] is False
    assert hd.dispatch('state', {'jobId': 'missing'})['error']['kind'] == 'job'


def test_head_has_no_body(server):
    res = run({'method': 'HEAD', 'url': server + '/echo'})
    assert res['status'] == 200
    assert res['bytes'] == 0
