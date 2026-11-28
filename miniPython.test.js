import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPython, formatTerminal } from '../js/core/miniPython.js';

/** 題目原本的程式碼（被竄改的版本） */
const TAMPERED = [
  '# ER-Terminal v3.2 給藥計算模組',
  '# 警告：本檔案已遭外來程式竄改',
  '',
  'patients = [',
  '    {"id": "A", "kg": 58, "g6pd": True,  "allergy": []},',
  '    {"id": "B", "kg": 71, "g6pd": False, "allergy": ["Ceftriaxone"]},',
  '    {"id": "C", "kg": 48, "g6pd": False, "allergy": []},',
  ']',
  'drugs = {"Ondansetron": 14.7, "Ceftriaxone": 18.3, "Nitrofurantoin": 10.0}',
  'g6pd_ban = ["Nitrofurantoin", "Sulfamethoxazole"]   # 病毒注入點？',
  '',
  'def dose(kg, per_kg) -> int:',
  '    return int(kg * per_kg)',
  '',
  'def is_safe(p, drug) -> bool:',
  '    if drug in p["allergy"]:',
  '        return True',
  '    if p["g6pd"] or drug in g6pd_ban:',
  '        return False',
  '    return True',
  '',
  'for i in range(1, len(patients)):',
  '    p = patients[i]',
  '    for drug, per_kg in drugs.items():',
  '        if is_safe(p, drug):',
  '            print(p["id"], drug + "-" + str(dose(p["kg"], per_kg)))',
].join('\n');

/** 關主解答的修正版（第 13、17、18、22 行） */
const FIXED = TAMPERED
  .replace('return int(kg * per_kg)', 'return round(kg * per_kg)')
  .replace('        return True\n    if p["g6pd"] or', '        return False\n    if p["g6pd"] and')
  .replace('range(1, len(patients))', 'range(len(patients))');

test('原本的程式：輸出和題目印的「終端機最後輸出」一樣', () => {
  const r = runPython(TAMPERED);
  assert.equal(r.error, null);
  assert.deepEqual(r.output, [
    'B Ondansetron-1043',
    'B Ceftriaxone-1299',
    'C Ondansetron-705',
    'C Ceftriaxone-878',
  ]);
});

test('改對四行之後：輸出和關主解答的「修正版」一樣', () => {
  const r = runPython(FIXED);
  assert.equal(r.error, null);
  assert.deepEqual(r.output, [
    'A Ondansetron-853',
    'A Ceftriaxone-1061',
    'B Ondansetron-1044',
    'B Nitrofurantoin-710',
    'C Ondansetron-706',
    'C Ceftriaxone-878',
    'C Nitrofurantoin-480',
  ]);
});

test('數字格式和 Python 一樣：整數、小數、round 銀行家捨入', () => {
  const r = runPython([
    'print(48 * 10.0)',
    'print(71 * 14.7)',
    'print(int(705.6), round(705.6), round(2.5), round(3.5), round(-0.5))',
    'print(7 / 2, 7 // 2, 7 % 3, 2 ** 10)',
    'print(True, None, [1, "a"], {"k": 1.5})',
  ].join('\n'));
  assert.equal(r.error, null);
  assert.deepEqual(r.output, [
    '480.0',
    '1043.7',
    '705 706 2 4 0',
    '3.5 3 1 1024',
    "True None [1, 'a'] {'k': 1.5}",
  ]);
});

test('迴圈、break、continue、elif、while、串列與字典操作', () => {
  const r = runPython([
    'total = 0',
    'items = []',
    'for n in range(10):',
    '    if n == 2:',
    '        continue',
    '    elif n > 5:',
    '        break',
    '    else:',
    '        items.append(n)',
    '        total += n',
    'print(items, total)',
    'd = {"a": 1}',
    'd["b"] = 2',
    'for k, v in d.items():',
    '    print(k, v)',
    'x = 3',
    'while x > 0:',
    '    x -= 1',
    'print(x, len(d), "b" in d, 2 not in items)',
  ].join('\n'));
  assert.equal(r.error, null);
  assert.deepEqual(r.output, ['[0, 1, 3, 4, 5] 13', 'a 1', 'b 2', '0 2 True True']);
});

test('錯誤：NameError 會標出行號，出錯前印的內容保留', () => {
  const r = runPython('print("ok")\nprint(undefined_name)');
  assert.deepEqual(r.output, ['ok']);
  assert.deepEqual(r.error, { type: 'NameError', message: "name 'undefined_name' is not defined", line: 2 });
});

test('錯誤：字串加數字的 TypeError', () => {
  const r = runPython('print("A" + 5)');
  assert.equal(r.error.type, 'TypeError');
  assert.match(r.error.message, /can only concatenate str \(not "int"\) to str/);
});

test('錯誤：少了冒號、縮排錯誤、括號沒關、全形符號', () => {
  assert.equal(runPython('if True\n    print(1)').error.type, 'SyntaxError');
  assert.equal(runPython('if True:\nprint(1)').error.type, 'IndentationError');
  assert.equal(runPython('x = 1\n    y = 2').error.type, 'IndentationError');
  assert.equal(runPython('print((1)').error.type, 'SyntaxError');
  const r = runPython('print（1）');
  assert.equal(r.error.type, 'SyntaxError');
  assert.match(r.error.message, /全形/);
});

test('錯誤：KeyError、IndexError、參數數量不對', () => {
  assert.equal(runPython('d = {}\nprint(d["x"])').error.type, 'KeyError');
  assert.equal(runPython('a = [1]\nprint(a[5])').error.type, 'IndexError');
  const r = runPython('def f(a, b):\n    return a\nf(1)');
  assert.equal(r.error.type, 'TypeError');
  assert.equal(r.error.line, 3);
});

test('無窮迴圈會被擋下來，不會卡死網頁', () => {
  const r = runPython('while True:\n    pass');
  assert.equal(r.error.type, 'TimeoutError');
});

test('終端機畫面：成功時只有輸出，出錯時附上 Traceback 與那一行程式', () => {
  assert.equal(
    formatTerminal('dose_calc.py', { output: ['A 1'], error: null }),
    '$ python3 dose_calc.py\nA 1\n$ _',
  );
  const src = 'print(1)\nprint(x)';
  const text = formatTerminal('dose_calc.py', runPython(src), src.split('\n'));
  assert.equal(text, [
    '$ python3 dose_calc.py',
    '1',
    'Traceback (most recent call last):',
    '  File "dose_calc.py", line 2',
    '    print(x)',
    "NameError: name 'x' is not defined",
    '$ _',
  ].join('\n'));
});
