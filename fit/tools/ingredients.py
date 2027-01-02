"""Convert the RDA National Standard Food Composition DB 10.4 workbook (openpyxl)."""
import json
import sys
from pathlib import Path

from openpyxl import load_workbook

source, target = map(Path, sys.argv[1:])
book = load_workbook(source, read_only=True, data_only=True)
sheet = book['국가표준식품성분 Database 10.4']
codes = {index: code for index, code, *_ in book['부록2)식품코드,국문명,영문명,학명 정보 '].iter_rows(min_row=2, values_only=True)}
rows = iter(sheet.values)
group, labels, units = next(rows), next(rows), next(rows)
columns = {
    'kcal': (5, '에너지', 'kcal'), 'protein': (7, '단백질', 'g'),
    'fat': (8, '지방', 'g'), 'carb': (10, '탄수화물', 'g'),
    'sugar': (11, '당류', 'g'), 'fiber': (18, '총식이섬유', 'g'),
    'calcium': (21, '칼슘', 'mg'), 'iron': (22, '철', 'mg'),
    'potassium': (25, '칼륨', 'mg'), 'sodium': (26, '나트륨', 'mg'),
    'vitaminA': (33, '비타민A', 'μg'), 'vitaminC': (50, '비타민C', 'mg'),
    'vitaminD': (51, '비타민D', 'μg'), 'cholesterol': (87, '콜레스테롤', 'mg'),
    'saturated': (90, '총포화지방산', 'g'), 'trans': (131, '총트랜스지방산', 'g')
}
if '100g' not in group[3]:
    raise ValueError('Unexpected reference amount')
for i, label, unit in columns.values():
    if ''.join((labels[i] or group[i]).split()) != label or units[i] != unit:
        raise ValueError(label)
foods = {}
for row in rows:
    code = 'RDA-' + codes[row[0]]
    if code in foods or not row[3] or not isinstance(row[5], (int, float)):
        raise ValueError(code)
    # Trace marks and unreported nutrients are not measured zeroes.
    item = {key: row[i] for key, (i, _, _) in columns.items()
            if isinstance(row[i], (int, float)) and row[i] >= 0}
    foods[code] = dict(item, name=row[3].strip(), code=code, basis=100, unit='g',
                       source='농촌진흥청 국가표준식품성분 DB 10.4')
if len(foods) != 3366:
    raise ValueError('Unexpected row count')
with target.open('x', encoding='utf-8') as out:
    json.dump(list(foods.values()), out, ensure_ascii=False, allow_nan=False, separators=(',', ':'))
print(len(foods), target)
