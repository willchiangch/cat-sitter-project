package org.springframework.jdbc.datasource.init;

import java.util.List;

/**
 * 測試用存取口：Spring Framework 7 把 {@code ScriptUtils.splitSqlScript} 改為 package-private，SD-NOTIFY §10.2 指定以它拆預檢檔語句
 * （不用 {@code executeSqlScript}，因為會丟棄 SELECT 結果集）。放在同套件轉呼叫，拆句規則與 {@code executeSqlScript} 完全一致。
 */
public final class ScriptSplitAccess {

    private ScriptSplitAccess() {
    }

    public static void splitSqlScript(String script, List<String> statements) {
        ScriptUtils.splitSqlScript(null, script, ScriptUtils.DEFAULT_STATEMENT_SEPARATOR, ScriptUtils.DEFAULT_COMMENT_PREFIXES,
                ScriptUtils.DEFAULT_BLOCK_COMMENT_START_DELIMITER, ScriptUtils.DEFAULT_BLOCK_COMMENT_END_DELIMITER, statements);
    }
}
