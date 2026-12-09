import csv
import json

from utils.p111_convert_json_to_csv_utils import convert_json_to_csv


def write_json(tmp_path, payload):
    path = tmp_path / 'data.json'
    path.write_text(json.dumps(payload, ensure_ascii=False), encoding='utf-8')
    return path


def read_csv(path):
    with open(path, encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


def test_array_of_objects(tmp_path):
    src = write_json(tmp_path, [{'name': '张三', 'age': 20}, {'name': '李四', 'age': 21}])

    out = convert_json_to_csv(str(src))

    assert out == str(src) + '.csv'
    assert read_csv(out) == [
        {'name': '张三', 'age': '20'},
        {'name': '李四', 'age': '21'},
    ]


def test_union_of_keys_keeps_first_seen_order(tmp_path):
    src = write_json(tmp_path, [{'a': 1, 'b': 2}, {'b': 3, 'c': 4}])

    rows = read_csv(convert_json_to_csv(str(src)))

    assert list(rows[0].keys()) == ['a', 'b', 'c']
    assert rows[0] == {'a': '1', 'b': '2', 'c': ''}
    assert rows[1] == {'a': '', 'b': '3', 'c': '4'}


def test_single_object_is_treated_as_one_row(tmp_path):
    src = write_json(tmp_path, {'a': 1, 'b': 2})

    rows = read_csv(convert_json_to_csv(str(src)))

    assert rows == [{'a': '1', 'b': '2'}]


def test_output_has_utf8_bom_for_excel(tmp_path):
    src = write_json(tmp_path, [{'a': 1}])

    out = convert_json_to_csv(str(src))

    assert open(out, 'rb').read().startswith(b'\xef\xbb\xbf')


def test_commas_and_newlines_are_escaped(tmp_path):
    src = write_json(tmp_path, [{'text': 'a,b\nc'}, {'text': 'plain'}])

    rows = read_csv(convert_json_to_csv(str(src)))

    assert rows[0]['text'] == 'a,b\nc'
    assert rows[1]['text'] == 'plain'


def test_invalid_json_does_not_create_csv(tmp_path, capsys):
    src = tmp_path / 'bad.json'
    src.write_text('not json', encoding='utf-8')

    convert_json_to_csv(str(src))

    assert not (tmp_path / 'bad.json.csv').exists()
    assert 'Error:' in capsys.readouterr().out
