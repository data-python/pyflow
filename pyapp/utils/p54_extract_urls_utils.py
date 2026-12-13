import requests as rq
from bs4 import BeautifulSoup

HEADERS = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 '
                  '(KHTML, like Gecko) Chrome/126.0 Safari/537.36'
}


def normalize_url(url):
    url = (url or '').strip()
    if not url.startswith(('http://', 'https://')):
        url = 'https://' + url
    return url


def extract_url(url):
    data = rq.get(normalize_url(url), headers=HEADERS, timeout=15)
    data.encoding = data.apparent_encoding

    soup = BeautifulSoup(data.text, 'html.parser')
    links = []
    for link in soup.find_all('a'):
        href = link.get('href')
        # 原实现直接对 None 做 in 判断，遇到无 href 的 a 标签会抛 TypeError
        if not href:
            continue
        href = href.strip()
        if href in ('/', '#') or href.startswith('javascript:'):
            continue
        links.append(href)

    return links
