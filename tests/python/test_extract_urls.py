import pytest

from utils import p151_extract_urls_utils as extract_urls_utils


class FakeResponse:
    text = ''

    def __init__(self, text):
        self.text = text
        self.encoding = None
        self.apparent_encoding = 'utf-8'


@pytest.mark.parametrize(
    'raw, expected',
    [
        ('example.com', 'https://example.com'),
        ('http://example.com', 'http://example.com'),
        ('  https://example.com/a  ', 'https://example.com/a'),
        ('', 'https://'),
    ],
)
def test_normalize_url(raw, expected):
    assert extract_urls_utils.normalize_url(raw) == expected


def test_extract_url_filters_nav_links(monkeypatch):
    html = '''
    <html><body>
      <a href="/about">关于</a>
      <a href="#">锚点</a>
      <a href="javascript:void(0)">脚本</a>
      <a>没有 href</a>
      <a href=" https://example.com/x ">外链</a>
    </body></html>
    '''
    calls = {}

    def fake_get(url, headers=None, timeout=None):
        calls['url'] = url
        calls['headers'] = headers
        calls['timeout'] = timeout
        return FakeResponse(html)

    monkeypatch.setattr(extract_urls_utils.rq, 'get', fake_get)

    links = extract_urls_utils.extract_url('example.com')

    assert links == ['/about', 'https://example.com/x']
    assert calls['url'] == 'https://example.com'
    assert calls['timeout'] == 15
    assert 'Mozilla' in calls['headers']['User-Agent']
