import csv
import json


def convert_json_to_csv(jsonPath):
    '''

    把 [{"a": 1, "b": 2}, ...] 形式的 JSON 数组转成同名 .csv
    原实现用字符串拼逗号，行尾多一个逗号、字段含逗号就全错，这里改用 csv 模块
    '''
    out_path = jsonPath + '.csv'

    try:
        with open(jsonPath, 'r', encoding='utf-8-sig') as f:
            data = json.load(f)

        if isinstance(data, dict):
            data = [data]
        if not isinstance(data, list) or not data:
            raise ValueError('JSON 顶层需要是非空对象数组')

        # 按出现顺序收集列名，兼容不同对象字段不一致的情况
        headers = []
        for obj in data:
            for key in obj:
                if key not in headers:
                    headers.append(key)

        # utf-8-sig，Excel 打开不乱码
        with open(out_path, 'w', encoding='utf-8-sig', newline='') as f:
            writer = csv.DictWriter(f, fieldnames=headers, extrasaction='ignore')
            writer.writeheader()
            writer.writerows(data)

    except Exception as ex:
        print(f'Error: {str(ex)}')

    return out_path
