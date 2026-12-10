package com.petsitter.interfaces.controller.supply;

import com.petsitter.application.service.supply.TaiwanDistrictCatalog;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

/** SP6 {@code GET /api/service-areas}（SD-SUPPLY §6.3、§5.4）：任何已登入角色可讀。 */
@RestController
@RequiredArgsConstructor
public class ServiceAreaController {

    private final TaiwanDistrictCatalog catalog;

    @GetMapping("/api/service-areas")
    @PreAuthorize("isAuthenticated()")
    public TaiwanDistrictCatalog.Catalog serviceAreas() {
        return catalog.catalog();
    }
}
