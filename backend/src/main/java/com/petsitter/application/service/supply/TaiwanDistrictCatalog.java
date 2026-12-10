package com.petsitter.application.service.supply;

import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * 內建台灣縣市行政區清單（SD-SUPPLY §5.4、決策 D-10）：{@code supply/taiwan-districts.json} 為唯一來源，啟動時載入為不可變集合
 * （靜態資料）；檔案缺漏或格式錯 → 啟動失敗。以 (縣市, 行政區) <b>成對</b>比對，一律「臺」寫法、不接受別名。
 * <p>
 * 資料來源：內政部國土測繪中心「國土測繪圖資服務雲」API（{@code https://api.nlsc.gov.tw/other/ListCounty}、
 * {@code /other/ListTown1/{縣市代碼}}，對應內政部「全國行政區域代碼」鄉鎮市區層級），2026-12-10 取得：22 個縣市、368 個鄉鎮市區
 * （2014-12-25 起現行行政區劃）。縣市依行政區域代碼（直轄市 → 臺灣省 → 福建省）、鄉鎮市區依 towncode 排序。JSON 的
 * {@code _source} 欄同樣記載來源，不輸出到 SP6。
 */
@Component
public class TaiwanDistrictCatalog {

    static final String RESOURCE = "supply/taiwan-districts.json";

    public record City(String city, List<String> districts) {
    }

    /** SP6 回應（= §5.4 檔案的 {@code version} 與 {@code cities}）。 */
    public record Catalog(String version, List<City> cities) {
    }

    private final Catalog catalog;
    private final Set<String> pairs;

    public TaiwanDistrictCatalog(JsonMapper jsonMapper) {
        try (InputStream in = new ClassPathResource(RESOURCE).getInputStream()) {
            JsonNode root = jsonMapper.readTree(in);
            String version = root.get("version").stringValue();
            List<City> cities = new ArrayList<>();
            Set<String> keys = new HashSet<>();
            Set<String> cityNames = new LinkedHashSet<>();
            for (JsonNode c : root.get("cities")) {
                String city = c.get("city").stringValue();
                if (!cityNames.add(city)) {
                    throw new IllegalStateException("duplicate city " + city);
                }
                List<String> districts = new ArrayList<>();
                for (JsonNode d : c.get("districts")) {
                    String district = d.stringValue();
                    if (district == null || district.isBlank() || !keys.add(key(city, district))) {
                        throw new IllegalStateException("invalid district in " + city);
                    }
                    districts.add(district);
                }
                cities.add(new City(city, List.copyOf(districts)));
            }
            if (cities.isEmpty()) {
                throw new IllegalStateException("empty district catalog");
            }
            this.catalog = new Catalog(version, List.copyOf(cities));
            this.pairs = Set.copyOf(keys);
        } catch (IOException | RuntimeException e) {
            throw new IllegalStateException("cannot load " + RESOURCE, e);
        }
    }

    public Catalog catalog() {
        return catalog;
    }

    public boolean contains(String city, String district) {
        return city != null && district != null && pairs.contains(key(city, district));
    }

    private static String key(String city, String district) {
        return city + "\u0000" + district;
    }
}
