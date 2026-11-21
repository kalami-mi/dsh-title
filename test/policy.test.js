import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  DEFAULT_MAX_TITLE_BYTES,
  TITLE_FRAME_BYTES,
  bodyBudget,
  byteLength,
  charLength,
  chineseBudget,
  clip,
  fitTitle,
  isGreetingOnly,
  isPureAcknowledgement,
  latinBudget,
  projectHint,
  stripOuterProjectPrefix,
  validateTitle,
} from '../lib/policy.js'

test('合规标题原样通过，并规整空白', () => {
  for (const title of ['🧩 邮箱验证码｜过期排查', '🎬 图像模型评测｜视频策划', '🎨 登录表单｜布局优化', '🧩 Email verification｜Fix expiry']) {
    const result = validateTitle(title)
    assert.equal(result.ok, true, title)
    assert.equal(result.title, title)
  }
  assert.equal(validateTitle('  🧩   邮箱验证码｜过期排查  ').title, '🧩 邮箱验证码｜过期排查')
})

test('⚙️ 有无变体选择符都接受，输出规范写法', () => {
  const withSelector = validateTitle('⚙️ Node 环境｜安装配置')
  const bare = validateTitle('⚙ Node 环境｜安装配置')
  assert.equal(withSelector.ok, true)
  assert.equal(bare.ok, true)
  assert.equal(withSelector.title, bare.title)
  assert.ok(withSelector.title.startsWith('⚙️ '))
})

test('结构违规逐项拒绝', () => {
  const cases = {
    '邮箱验证码｜过期排查': 'bad-emoji',
    '🛠️ 邮箱注册修复': 'bad-emoji',
    '🧩邮箱验证码｜过期排查': 'missing-space',
    '🧩 邮箱验证码过期排查': 'missing-separator',
    '🧩 邮箱验证码|过期排查': 'ascii-separator',
    '🧩 邮箱｜验证码｜过期': 'many-separators',
    '🧩 ｜过期排查': 'empty-part',
    '🧩 邮箱验证码｜': 'empty-part',
    '🧩 邮箱验证码 ｜过期排查': 'spaces-around-separator',
    '🧩 邮箱验证码｜ 过期排查': 'spaces-around-separator',
    '🧩 邮箱🎬验证码｜过期排查': 'extra-emoji',
    '': 'empty',
  }
  for (const [title, reason] of Object.entries(cases)) {
    const result = validateTitle(title)
    assert.equal(result.ok, false, title)
    assert.equal(result.reason, reason, title)
  }
  assert.equal(validateTitle(undefined).reason, 'not-string')
})

test('长度上限按 UTF-8 字节，与宿主 maxTitleBytes 同口径（中文 1 字 3 字节）', () => {
  // 宿主默认 maxTitleBytes = 80。框架开销按最大的 emoji（⚙️ 带变体选择符）算，是保守值。
  assert.equal(TITLE_FRAME_BYTES, 10)
  assert.equal(bodyBudget(80), 70)
  assert.equal(chineseBudget(80), 21)
  assert.equal(byteLength('中文'), 6)
  assert.equal(charLength('中文'), 2)

  // 13 个汉字 + 13 个汉字 = 86 字节，超过 80：字符数看着不多，但会被宿主硬截。
  const justOver = `🧩 ${'字'.repeat(13)}｜${'目'.repeat(13)}`
  assert.equal(charLength(justOver), 29)
  assert.equal(byteLength(justOver), 86)
  assert.equal(validateTitle(justOver).reason, 'too-long')

  // 12+12 = 80 字节，正好卡在预算上，通过。
  const exactlyFits = `🧩 ${'字'.repeat(12)}｜${'目'.repeat(12)}`
  assert.equal(byteLength(exactlyFits), 80)
  assert.equal(validateTitle(exactlyFits).ok, true)

  // 11+11 = 74 字节，留了余量。
  const fits = `🧩 ${'字'.repeat(11)}｜${'目'.repeat(11)}`
  assert.equal(byteLength(fits), 74)
  assert.equal(validateTitle(fits).ok, true)

  // 同样的字符数，拉丁字母只有 1 字节，远未超限。
  const latin = `🧩 ${'a'.repeat(12)}｜${'b'.repeat(12)}`
  assert.equal(byteLength(latin), 32)
  assert.equal(validateTitle(latin).ok, true)
})

test('预算跟着宿主配置走：maxBytes 变小后同样的标题被拒', () => {
  const title = '🧩 邮箱验证码｜过期排查'
  assert.equal(validateTitle(title).ok, true)
  assert.equal(validateTitle(title, { maxBytes: 20 }).reason, 'too-long')
  assert.equal(latinBudget(40), 24)
})

test('fitTitle：超预算时按结构缩短，不把「目标」截成单字', () => {
  const cases = [
    '🧩 邮箱注册与短信双通道验证码过期时间重发节流逻辑｜修复',
    '🧩 插件发布准备｜检查桌面端安装路径与文档示例并补充 macOS 命令说明与验证记录收尾',
    '🧩 一个非常非常非常非常非常非常非常非常非常非常非常长的对象名字｜修复',
  ]
  for (const input of cases) {
    assert.equal(validateTitle(input).ok, false, input)
    const fitted = fitTitle(input, DEFAULT_MAX_TITLE_BYTES)
    assert.equal(fitted.ok, true, input)
    assert.ok(byteLength(fitted.title) <= DEFAULT_MAX_TITLE_BYTES, `${input}: ${byteLength(fitted.title)}`)
    assert.equal(validateTitle(fitted.title).ok, true, fitted.title)
    // 目标必须仍有内容，且不是被砍到只剩一个字。
    assert.ok(charLength(fitted.goal) >= 2, `${input} → goal=${fitted.goal}`)
  }
})

test('fitTitle：预算内原样返回，结构不合规时原样报错', () => {
  const short = '🧩 邮箱验证码｜过期排查'
  assert.equal(fitTitle(short).title, short)
  assert.equal(fitTitle('没有 emoji').reason, 'bad-emoji')
  assert.equal(fitTitle('🧩 只有对象').reason, 'missing-separator')
})

test('字符数很长的拉丁标题也能通过，而同样字符数的中文会被字节预算拒绝', () => {
  // 43 个字符的拉丁标题只有 48 字节，远未触顶。
  const latin = `🧩 ${'a'.repeat(20)}｜${'b'.repeat(20)}`
  assert.equal(charLength(latin), 43)
  assert.equal(byteLength(latin), 48)
  assert.equal(validateTitle(latin).ok, true)
  // 同样 43 个字符换成汉字就是 128 字节。
  const chinese = `🧩 ${'字'.repeat(20)}｜${'目'.repeat(20)}`
  assert.equal(charLength(chinese), 43)
  assert.equal(byteLength(chinese), 128)
  assert.equal(validateTitle(chinese).reason, 'too-long')
  assert.equal(charLength('🧩 字'), 3)
})

test('邮箱、链接、路径、长数字串不允许出现在标题里', () => {
  for (const title of [
    '🧩 admin@example.com｜验证码',
    '🔎 https://example.com｜调研',
    '🧩 C:\\Users\\me｜路径整理',
    '🧩 订单 13800138000｜排查',
    '⚙️ sk-abcdefgh12345｜密钥配置',
  ]) {
    assert.equal(validateTitle(title).reason, 'sensitive', title)
  }
})

test('纯确认：只有确认词（可带语气词、标点、表情）才算', () => {
  for (const text of ['好的', '好的。', '收到！', 'OK', 'ok?', 'Thanks!', 'thank you', '继续', '👍', '嗯嗯', 'Got it', '  好  ']) {
    assert.equal(isPureAcknowledgement(text), true, text)
  }
  for (const text of ['好的，再把登录页也改一下', '继续修复验证码过期的问题', '推送', '提交', 'ok but add tests', '', '   ', '为什么']) {
    assert.equal(isPureAcknowledgement(text), false, text)
  }
})

test('“推送”“修复”等动作词不会被当成确认', () => {
  for (const text of ['推送', '提交一下', '修复', 'push it']) assert.equal(isPureAcknowledgement(text), false, text)
})

test('问候', () => {
  for (const text of ['你好', '你好！', 'Hello', 'hi', '在吗?']) assert.equal(isGreetingOnly(text), true, text)
  for (const text of ['你好，帮我看一下这个报错', 'hello world 程序怎么写']) assert.equal(isGreetingOnly(text), false, text)
})

test('外层项目名：工作目录末级为弱线索，通用目录与主目录不算', () => {
  assert.equal(projectHint('C:\\Users\\me\\Documents\\Maple', 'C:\\Users\\me'), 'Maple')
  assert.equal(projectHint('/home/me/code/maple-pay/', '/home/me'), 'maple-pay')
  assert.equal(projectHint('C:\\Users\\me', 'C:\\Users\\me'), '')
  assert.equal(projectHint('C:\\Users\\me\\Documents', 'C:\\Users\\me'), '')
  assert.equal(projectHint('C:\\Users\\me\\Documents\\deepseek-harness\\default-workspace', 'C:\\Users\\me'), '')
  assert.equal(projectHint('C:\\', undefined), '')
  assert.equal(projectHint(undefined, undefined), '')
})

test('去掉重复的外层项目前缀：只处理完整词，不截断不同名字', () => {
  assert.equal(stripOuterProjectPrefix('🧩 Maple 邮箱注册｜验证码修复', 'Maple'), '🧩 邮箱注册｜验证码修复')
  assert.equal(stripOuterProjectPrefix('🧩 maple-邮箱注册｜验证码修复', 'Maple'), '🧩 邮箱注册｜验证码修复')
  assert.equal(stripOuterProjectPrefix('🧩 MaplePay 回调｜重复发货修复', 'Maple'), '🧩 MaplePay 回调｜重复发货修复')
  // 剥掉后对象为空时保持原样。
  assert.equal(stripOuterProjectPrefix('🧩 Maple｜整体重构', 'Maple'), '🧩 Maple｜整体重构')
  // 没有线索或标题不合规时原样返回。
  assert.equal(stripOuterProjectPrefix('🧩 邮箱注册｜修复', ''), '🧩 邮箱注册｜修复')
  assert.equal(stripOuterProjectPrefix('随便什么', 'Maple'), '随便什么')
})

test('clip 头尾保留，长度受控', () => {
  assert.equal(clip('短文本', 10), '短文本')
  const clipped = clip('开头'.repeat(50) + '中间'.repeat(500) + '结尾'.repeat(50), 100)
  assert.ok(charLength(clipped) <= 104)
  assert.ok(clipped.startsWith('开头'))
  assert.ok(clipped.endsWith('结尾'))
})
