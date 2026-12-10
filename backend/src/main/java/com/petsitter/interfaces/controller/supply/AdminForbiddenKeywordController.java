package com.petsitter.interfaces.controller.supply;

import com.petsitter.application.service.supply.ForbiddenKeywordService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.UUID;

/** 敏感詞管理（SD-SUPPLY §6.2 SK1–SK3）。刻意沒有 PUT / PATCH（PRD-018 §9.1 X-8）。 */
@RestController
@RequestMapping("/api/admin/forbidden-keywords")
@RequiredArgsConstructor
@PreAuthorize("hasRole('ADMIN')")
public class AdminForbiddenKeywordController {

    private final ForbiddenKeywordService keywordService;

    /** SK1。 */
    @GetMapping
    public ForbiddenKeywordService.KeywordPage list(@RequestParam(required = false) String q,
                                                    @RequestParam(required = false) Integer page,
                                                    @RequestParam(required = false) Integer size) {
        return keywordService.list(q, page, size);
    }

    /** SK2（201）。 */
    @PostMapping
    public ResponseEntity<ForbiddenKeywordService.KeywordView> add(@RequestBody(required = false) JsonNode body) {
        return ResponseEntity.status(HttpStatus.CREATED).body(keywordService.add(body));
    }

    /** SK3（204）。 */
    @DeleteMapping("/{keywordId}")
    public ResponseEntity<Void> delete(@PathVariable UUID keywordId) {
        keywordService.delete(keywordId);
        return ResponseEntity.noContent().build();
    }
}
