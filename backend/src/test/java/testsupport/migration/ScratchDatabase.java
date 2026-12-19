package testsupport.migration;

import com.zaxxer.hikari.HikariDataSource;
import org.flywaydb.core.Flyway;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import javax.sql.DataSource;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.Statement;
import java.util.UUID;

/**
 * 遷移測試用的獨立資料庫（同一個 Testcontainers PostgreSQL 內 {@code CREATE DATABASE}）：可依版號 {@code target} 逐段執行
 * Flyway，在舊 schema 放樣本後再遷移（SD-TRUST KycMigrationIntegrationTest、SD-SUPPLY SupplyMigrationIntegrationTest）。
 */
public final class ScratchDatabase implements AutoCloseable {

    private final DataSource admin;
    private final String name;
    private final DriverManagerDataSource dataSource;
    public final JdbcTemplate jdbc;

    public ScratchDatabase(DataSource appDataSource) throws Exception {
        HikariDataSource hikari = (HikariDataSource) appDataSource;
        this.admin = appDataSource;
        this.name = "mig_" + UUID.randomUUID().toString().replace("-", "");
        try (Connection c = admin.getConnection(); Statement st = c.createStatement()) {
            c.setAutoCommit(true);
            st.execute("CREATE DATABASE " + name);
        }
        String url = hikari.getJdbcUrl().replaceFirst("(jdbc:postgresql://[^/]+/)[^?]*", "$1" + name);
        this.dataSource = new DriverManagerDataSource(url, hikari.getUsername(), hikari.getPassword());
        this.jdbc = new JdbcTemplate(dataSource);
    }

    /** 遷移到指定版號（含）；{@code null} = 最新。 */
    public void migrate(String target) {
        var config = Flyway.configure().dataSource(dataSource).locations("classpath:db/migration");
        if (target != null) {
            config.target(target);
        }
        config.load().migrate();
    }

    /**
     * 第二次發布模擬：{@code db/migration} 加上 {@code db/pending/*.sql.next}（複製到暫存目錄並去掉 {@code .next}），以真 Flyway
     * 依版號執行到 {@code target}（含；{@code null} = 最新）。與正式「移回 db/migration」後的執行方式相同（每檔一個交易）。
     */
    public void migrateWithPending(String target) throws Exception {
        Path dir = Files.createTempDirectory("pending-mig");
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath:db/pending/*.sql.next");
        for (Resource r : files) {
            String fn = r.getFilename();
            Files.write(dir.resolve(fn.substring(0, fn.length() - ".next".length())), r.getContentAsByteArray());
        }
        var config = Flyway.configure().dataSource(dataSource).locations("classpath:db/migration", "filesystem:" + dir);
        if (target != null) {
            config.target(target);
        }
        config.load().migrate();
    }

    public DataSource dataSource() {
        return dataSource;
    }

    @Override
    public void close() throws Exception {
        try (Connection c = admin.getConnection(); Statement st = c.createStatement()) {
            c.setAutoCommit(true);
            st.execute("DROP DATABASE IF EXISTS " + name + " WITH (FORCE)");
        }
    }
}
