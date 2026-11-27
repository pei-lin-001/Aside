import assert from 'node:assert/strict'
import test from 'node:test'

import { compile, evaluate } from '../src/renderer/src/expr.ts'

const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`)

test('四则运算按优先级结合', () => {
  assert.equal(evaluate('1 + 2 * 3'), 7)
  assert.equal(evaluate('(1 + 2) * 3'), 9)
  assert.equal(evaluate('10 - 4 - 3'), 3, '减法左结合')
  assert.equal(evaluate('100 / 10 / 5'), 2, '除法左结合')
  assert.equal(evaluate('2 * 3 + 4 * 5'), 26)
})

test('^ 右结合，且比一元负号和乘除绑得紧', () => {
  assert.equal(evaluate('2 ^ 3 ^ 2'), 512)
  assert.equal(evaluate('-2 ^ 2'), -4)
  assert.equal(evaluate('(-2) ^ 2'), 4)
  assert.equal(evaluate('2 ^ -1'), 0.5)
  assert.equal(evaluate('2 * 3 ^ 2'), 18)
})

test('一元负号与正号可以叠加', () => {
  assert.equal(evaluate('-3'), -3)
  assert.equal(evaluate('--3'), 3)
  assert.equal(evaluate('+3'), 3)
  assert.equal(evaluate('4 - -2'), 6)
  assert.equal(evaluate('-(1 + 2)'), -3)
})

test('数字支持小数与科学计数法', () => {
  assert.equal(evaluate('.5 + 0.25'), 0.75)
  assert.equal(evaluate('1.5e2'), 150)
  assert.equal(evaluate('2e-1'), 0.2)
})

test('函数与常量', () => {
  near(evaluate('sin(pi / 2)'), 1)
  near(evaluate('cos(0)'), 1)
  near(evaluate('atan(1) * 4'), Math.PI)
  near(evaluate('log(e)'), 1)
  near(evaluate('exp(0)'), 1)
  assert.equal(evaluate('sqrt(16)'), 4)
  assert.equal(evaluate('abs(-3)'), 3)
  assert.equal(evaluate('floor(2.9)'), 2)
  assert.equal(evaluate('min(3, 1, 2)'), 1)
  assert.equal(evaluate('max(3, 1 + 5, 2)'), 6)
  assert.ok(Number.isNaN(evaluate('asin(2)')))
  assert.equal(evaluate('sin(0)^2 + cos(0)^2'), 1)
})

test('变量来自 scope，同一份编译结果可以反复求值', () => {
  const f = compile('a * x ^ 2 + b')
  assert.equal(f({ a: 2, x: 3, b: 1 }), 19)
  assert.equal(f({ a: 1, x: 0, b: -5 }), -5)
  // A name that is also a constant resolves to the constant, not the scope.
  assert.equal(compile('pi')({ pi: 3 }), Math.PI)
})

test('除零和越界给出 Infinity / NaN，由调用方决定怎么画', () => {
  assert.equal(evaluate('1 / 0'), Infinity)
  assert.ok(Number.isNaN(evaluate('0 / 0')))
  assert.ok(Number.isNaN(evaluate('sqrt(-1)')))
})

test('错误输入抛出带原因的错误', () => {
  assert.throws(() => compile(''), /意外结束/)
  assert.throws(() => compile('1 +'), /意外结束/)
  assert.throws(() => compile('(1 + 2'), /缺少「\)」/)
  assert.throws(() => compile('1 + 2)'), /多出「\)」/)
  assert.throws(() => compile('1 2'), /多出「2」/)
  assert.throws(() => compile('* 2'), /位置不对/)
  assert.throws(() => compile('3 $ 4'), /无法识别的字符「\$」/)
  assert.throws(() => compile('foo(1)'), /不支持的函数「foo」/)
  assert.throws(() => compile('sin()'), /至少需要 1 个参数|需要 1 个参数/)
  assert.throws(() => compile('sin(1, 2)'), /需要 1 个参数，收到 2 个/)
  assert.throws(() => compile('min()'), /至少需要 1 个参数/)
})

test('未定义的变量在求值时报错，不会取到原型上的东西', () => {
  assert.throws(() => evaluate('k * 2', {}), /未定义的变量「k」/)
  assert.throws(() => evaluate('constructor', {}), /未定义的变量「constructor」/)
  assert.throws(() => evaluate('toString', {}), /未定义的变量「toString」/)
  assert.throws(() => compile('constructor(1)'), /不支持的函数「constructor」/)
})

test('不是 eval：能把 JavaScript 语法写进去也不会执行', () => {
  assert.throws(() => compile('process.exit()'))
  assert.throws(() => compile('1; 2'))
  assert.throws(() => compile('"a"'))
  assert.throws(() => compile('x => x'))
})
