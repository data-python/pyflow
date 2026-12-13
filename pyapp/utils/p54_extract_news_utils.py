import requests as rq
from gne import GeneralNewsExtractor

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36'
}


def extract_news(url):
    if not url.startswith(('http://', 'https://')):
        url = 'https://' + url

    data = rq.get(url, headers=HEADERS, timeout=15)
    data.encoding = data.apparent_encoding

    return extract_html(data.text)


def extract_html(html):
    extractor = GeneralNewsExtractor()
    # gne 返回 dict: title / author / publish_time / content / images ...
    return extractor.extract(html)
