// 两个页面的示例 SQL 单独放这里：页面与单测共用，避免两边各写一份漂移
export const MYBATIS_SAMPLE = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = #{tenantId,jdbcType=BIGINT}
  AND status = #{status,jdbcType=TINYINT}
  AND user_name LIKE CONCAT('%', #{keyword,jdbcType=VARCHAR}, '%')
ORDER BY id DESC LIMIT 20`

export const BEETLSQL_SAMPLE = `SELECT id, user_name, mobile, create_time
FROM sys_user
WHERE tenant_id = #{tenantId}
  AND status = #{status}
  AND create_time >= #{startTime}
  AND user_name LIKE #{keyword}
ORDER BY create_time DESC
LIMIT #{limit}`

const value = (type, value) => ({ type, value })

// 示例类型来自显式配置；粘贴自己的 SQL 时不会按参数名猜类型。
const commonSamples = [
  {
    id: 'crud', label: '增删改查综合',
    description: '四条静态语句：数字、文本、布尔、NULL、日期时间，以及跨语句同名参数联动。',
    sql: `-- 查：同一个 userId 也用于下面的修改和删除
SELECT id, user_name, enabled FROM sys_user
WHERE tenant_id = #{tenantId} AND id = #{userId};

-- 增：文本自动加引号，单引号会转义
INSERT INTO sys_user (id, tenant_id, user_name, enabled, create_time)
VALUES (#{newUser.id}, #{tenantId}, #{newUser.name}, #{enabled}, #{createdAt});

-- 改：空字符串与 NULL 不同
UPDATE sys_user
SET user_name = #{displayName}, remark = #{remark}, mobile = #{mobile}
WHERE tenant_id = #{tenantId} AND id = #{userId};

-- 删：只演示占位替换，不连接或执行数据库
DELETE FROM sys_user
WHERE tenant_id = #{tenantId} AND id = #{userId};`,
    values: {
      tenantId: value('number', '1001'), userId: value('number', '42'),
      'newUser.id': value('number', '43'), 'newUser.name': value('string', "O'Reilly"),
      enabled: value('boolean', 'true'), createdAt: value('datetime', '2026-12-08 09:30:00'),
      displayName: value('string', '张三'), remark: value('string', ''), mobile: value('null', ''),
    },
  },
  {
    id: 'insert', label: '新增 · 嵌套参数',
    description: '点号参数名原样保留；大整数按文本填写，避免精度丢失。',
    sql: `INSERT INTO sys_user (id, user_name, balance, enabled, birthday)
VALUES (#{user.id}, #{user.name}, #{user.balance}, #{user.enabled}, #{user.birthday});`,
    values: {
      'user.id': value('number', '9007199254740993'), 'user.name': value('string', '李四'),
      'user.balance': value('number', '128.50'), 'user.enabled': value('boolean', 'false'),
      'user.birthday': value('date', '1996-05-20'),
    },
  },
  {
    id: 'update', label: '修改 · 空串与 NULL',
    description: '空文本生成两个单引号，NULL 不加引号，false 和 0 各自保留。',
    sql: `UPDATE sys_user
SET nickname = #{nickname}, mobile = #{mobile},
    enabled = #{enabled}, login_count = #{loginCount}
WHERE id = #{userId};`,
    values: { nickname: value('string', ''), mobile: value('null', ''),
      enabled: value('boolean', 'false'), loginCount: value('number', '0'), userId: value('number', '42') },
  },
  {
    id: 'delete', label: '删除 · IN 多个占位',
    description: 'IN 中每个值各占一个位置；不会把逗号分隔的文本自动展开为列表。',
    sql: `DELETE FROM sys_user
WHERE tenant_id = #{tenantId}
  AND id IN (#{firstId}, #{secondId}, #{thirdId})
  AND status = #{status};`,
    values: { tenantId: value('number', '1001'), firstId: value('number', '41'),
      secondId: value('number', '42'), thirdId: value('number', '43'), status: value('string', 'disabled') },
  },
  {
    id: 'batch', label: '批量新增 · 多行占位',
    description: '显式写出两行 VALUES，演示点号参数与共享创建时间；不执行循环模板。',
    sql: `INSERT INTO demo_dept (id, name, date_create)
VALUES
  (#{first.id}, #{first.name}, #{createdAt}),
  (#{second.id}, #{second.name}, #{createdAt});`,
    values: { 'first.id': value('number', '10'), 'first.name': value('string', '研发部'),
      'second.id': value('number', '20'), 'second.name': value('string', '运营部'),
      createdAt: value('datetime', '2026-12-08 09:30:00') },
  },
  {
    id: 'range', label: '查询 · 日期与范围',
    description: '日期、完整时间、金额范围、LIKE 通配符与分页数字。',
    sql: `SELECT id, order_no, amount FROM sys_order
WHERE business_date = #{businessDate}
  AND create_time >= #{startTime} AND create_time < #{endTime}
  AND amount >= #{minAmount} AND amount < #{maxAmount}
  AND order_no LIKE #{keyword}
ORDER BY id DESC LIMIT #{limit} OFFSET #{offset};`,
    values: { businessDate: value('date', '2026-12-08'),
      startTime: value('datetime', '2026-12-08 00:00:00'), endTime: value('datetime', '2026-12-09 00:00:00'),
      minAmount: value('number', '0'), maxAmount: value('number', '999.50'),
      keyword: value('string', '%PY%'), limit: value('number', '20'), offset: value('number', '0') },
  },
  {
    id: 'linked', label: '查询 · 重复与同名边界',
    description: '同名参数两处联动；user.id 与 user_id 是两个独立参数。注释和字符串中的占位文本不替换。',
    sql: `-- 注释里的 #{ignored} 保持原样
SELECT '#{notAParam}' AS literal, id FROM sys_user
WHERE (created_by = #{operator} OR updated_by = #{operator})
  AND id = #{user.id} AND legacy_id = #{user_id};`,
    values: { operator: value('string', 'admin'), 'user.id': value('number', '42'), user_id: value('number', '420') },
  },
]

// 动态模板示例：只放 B1 能算的结构（if / choose / where / set），不放 ${} 和循环，
// 免得示例一打开就是一片拒绝原因。
const MYBATIS_DYNAMIC_SAMPLE = `SELECT u.id, u.user_name, o.order_no
FROM sys_user u
LEFT JOIN sys_user_order o ON u.id = o.user_id
<where>
  <if test="userName != null and userName != ''">
    AND u.user_name LIKE CONCAT('%', #{userName}, '%')
  </if>
  <choose>
    <when test="orderStatus == 1">AND o.order_status = #{orderStatus}</when>
    <when test="orderStatus == 2">AND o.order_status = #{orderStatus}</when>
    <otherwise>AND o.order_status IS NOT NULL</otherwise>
  </choose>
</where>

UPDATE sys_user
<set>
  <if test="displayName != null">display_name = #{displayName},</if>
  <if test="enabled != null">enabled = #{enabled},</if>
</set>
WHERE id = #{userId}`

const BEETLSQL_TRIM_SAMPLE = `UPDATE sys_user
-- @trim({prefix:"SET", suffixOverrides:","}){
-- @if(!isEmpty(name)){
name = #{name},
-- @}
-- @if(!isEmpty(mobile)){
mobile = #{mobile},
-- @}
-- @}
WHERE id = #{id};

SELECT a.* FROM sys_user a
-- @where(){
-- @if(!isEmpty(age)){
AND a.age >= #{age}
-- @}
-- @if(!isEmpty(status)){
AND a.status = #{status}
-- @}
-- @}`

const BEETLSQL_DYNAMIC_SAMPLE = `SELECT id, user_name FROM sys_user
WHERE 1 = 1
-- @if(!isEmpty(userName)){
  AND user_name = #{userName}
-- @else{
  AND user_name = 'guest'
-- @}
ORDER BY id DESC`

const MYBATIS_FRAGMENT_SAMPLE = `<sql id="userBase">
  \${prefix}.id, \${prefix}.user_name, \${prefix}.enabled
</sql>
<sql id="pageTail">ORDER BY u.id DESC LIMIT #{limit}</sql>

SELECT
<include refid="userBase">
  <property name="prefix" value="u"/>
</include>
FROM sys_user u
WHERE u.user_name = #{userName}
<include refid="pageTail"/>`

const IDENTIFIER_SAMPLE = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = #{tenantId}
ORDER BY #{sortColumn} DESC, id ASC
LIMIT #{limit}`

const MYBATIS_FOREACH_SAMPLE = `INSERT INTO demo_dept (name, create_time)
VALUES
<foreach collection="rows" item="it" separator=",">
  (#{it.name}, #{it.createTime})
</foreach>;

UPDATE sys_user SET enabled = TRUE
WHERE id IN
<foreach collection="ids" item="id" open="(" close=")" separator=",">#{id}</foreach>`

const BEETL_IDENTIFIER_SAMPLE = `SELECT id, user_name, create_time
FROM sys_user
WHERE tenant_id = #{tenantId}
ORDER BY #{sortColumn} DESC, id ASC
LIMIT #{limit}`

const BEETLSQL_FOR_SAMPLE = `-- 每行一条 INSERT，行数由右侧“循环行编辑器”决定
-- @for(it in rows){
INSERT INTO demo_dept (name, create_time) VALUES (#{it.name}, #{it.createTime});
-- @}`

export const MYBATIS_SAMPLES = [
  ...commonSamples,
  { id: 'query', label: '查询 · jdbcType 后缀', sql: MYBATIS_SAMPLE,
    description: '演示 jdbcType 后缀只记录不推断类型，以及 CONCAT 模糊查询。',
    values: { tenantId: value('number', '1001'), status: value('number', '1'), keyword: value('string', '张') },
  },
  { id: 'identifier', label: '标识符 · 排序字段', sql: IDENTIFIER_SAMPLE,
    description: 'ORDER BY 后是标识符，不能加引号：类型选“标识符 identifier”按原文插入；带空格、引号、分号的输入直接报错。',
    values: { tenantId: value('number', '1001'), sortColumn: value('identifier', 'create_time'), limit: value('number', '20') },
  },
  { id: 'fragment', label: '动态模板 · 片段复用', sql: MYBATIS_FRAGMENT_SAMPLE,
    description: 'sql 定义不输出，include 按 refid 原地展开；片段里的 \${prefix} 由 <property> 换掉，#{参数} 仍是一个独立槽。',
    values: {} },
  { id: 'foreach', label: '动态模板 · 循环展开', sql: MYBATIS_FOREACH_SAMPLE,
    description: 'foreach 的行由你给：右边增删行、填字段，展开后每个占位都能单独改；不替你造集合数据。',
    values: {} },
  { id: 'dynamic', label: '动态模板 · 可展开', sql: MYBATIS_DYNAMIC_SAMPLE,
    description: '演示 if / choose / where / set：条件按已填参数求值，判不了的开关交给你，收敛结果附假设清单。',
    values: {
      userName: value('string', '张'), orderStatus: value('number', '1'),
      displayName: value('string', '张三'), enabled: value('boolean', 'true'), userId: value('number', '9'),
    } },
]

export const BEETLSQL_SAMPLES = [
  ...commonSamples,
  { id: 'identifier', label: '标识符 · 排序字段', sql: BEETL_IDENTIFIER_SAMPLE,
    description: 'BeetlSQL 原生用 ${} 原样输出，本工具不放开 ${}：类型选“标识符 identifier”，生成的 SQL 一样不加引号。',
    values: { tenantId: value('number', '1001'), sortColumn: value('identifier', 'create_time'), limit: value('number', '20') },
  },
  { id: 'query', label: '查询 · 分页占位', sql: BEETLSQL_SAMPLE,
    description: '演示纯 #{name} 占位：租户、状态、起始时间、LIKE 和 LIMIT。',
    values: { tenantId: value('number', '1001'), status: value('number', '1'),
      startTime: value('datetime', '2026-12-08 00:00:00'), keyword: value('string', '%张%'), limit: value('number', '50') },
  },
  { id: 'identifier', label: '标识符 · 排序字段', sql: BEETL_IDENTIFIER_SAMPLE,
    description: 'BeetlSQL 惯用 ${} 原样输出，本工具不放开 ${}，改用“标识符 identifier”类型：ORDER BY 后按原文插入。',
    values: { tenantId: value('number', '1001'), sortColumn: value('identifier', 'create_time'), limit: value('number', '20') },
  },
  { id: 'foreach', label: '动态模板 · 循环展开', sql: BEETLSQL_FOR_SAMPLE,
    description: 'BeetlSQL 的 -- @for 同样按行展开：加一行就多一条 INSERT，字段值由你给。',
    values: {} },
  { id: 'trim', label: '动态模板 · where / trim', sql: BEETLSQL_TRIM_SAMPLE,
    description: '-- @where(){ 全空不输出、首个 AND 去掉；-- @trim({prefix:"SET", suffixOverrides:","}){ 去尾逗号；一行多指令也认。',
    values: { name: value('string', '李四'), mobile: value('string', ''), id: value('number', '9'),
      age: value('number', '18'), status: value('string', '') } },
  { id: 'dynamic', label: '动态模板 · 可展开', sql: BEETLSQL_DYNAMIC_SAMPLE,
    description: '演示 -- @if / -- @else：条件成立走 if 段，不成立走 else 段，同样列出假设。',
    values: { userName: value('string', '张') } },
]
