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
