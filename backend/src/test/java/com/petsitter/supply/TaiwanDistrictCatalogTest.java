package com.petsitter.supply;

import com.petsitter.application.service.supply.TaiwanDistrictCatalog;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("SD-SUPPLY TaiwanDistrictCatalogTest（§5.4）")
class TaiwanDistrictCatalogTest {

    private final TaiwanDistrictCatalog catalog = new TaiwanDistrictCatalog(JsonMapper.builder().build());

    @Test
    @DisplayName("PRD-018 AC-1.2 縣市 22、行政區 368；不含以「台」開頭的縣市；臺北市大安區、新北市板橋區、基隆市中正區、臺北市中正區存在；成對比對、不接受別名")
    void catalog() {
        TaiwanDistrictCatalog.Catalog c = catalog.catalog();
        assertThat(c.version()).isEqualTo("2014-12-25");
        assertThat(c.cities()).hasSize(22);
        assertThat(c.cities().stream().mapToInt(x -> x.districts().size()).sum()).isEqualTo(368);
        assertThat(c.cities()).noneMatch(x -> x.city().startsWith("台"));
        assertThat(catalog.contains("臺北市", "大安區")).isTrue();
        assertThat(catalog.contains("新北市", "板橋區")).isTrue();
        assertThat(catalog.contains("基隆市", "中正區")).isTrue();
        assertThat(catalog.contains("臺北市", "中正區")).isTrue();
        assertThat(catalog.contains("雲林縣", "臺西鄉")).isTrue();
        assertThat(catalog.contains("臺東縣", "臺東市")).isTrue();
        assertThat(catalog.contains("台北市", "大安區")).isFalse();
        assertThat(catalog.contains("臺北市", "板橋區")).isFalse();
        assertThat(catalog.contains("新竹市", "東區") && catalog.contains("嘉義市", "東區") && catalog.contains("臺南市", "東區")).isTrue();
    }
}
