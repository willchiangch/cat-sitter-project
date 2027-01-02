package com.petsitter.application.service.order;

import com.petsitter.application.service.fulfill.ServiceDateRange;
import com.petsitter.application.service.fulfill.VisitQueryService;
import com.petsitter.application.service.fulfill.VisitView;
import com.petsitter.domain.model.order.Order;
import com.petsitter.domain.model.order.OrderItem;
import com.petsitter.domain.model.order.OrderItemSource;
import com.petsitter.domain.repository.order.OrderItemRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.time.LocalDate;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * E2 / E3 / E4 / E27 / E30 {@code firstServiceDate} / {@code lastServiceDate} 唯一計算處（SD-ORDER §2.4.2、§6.3「服務期間口徑」，
 * PRD-009 BR-27，M41）：
 * <ol>
 *   <li>有有效行程（status ≠ CANCELLED）→ 有效行程首末日（不讀 {@code orders.first_service_date}）</li>
 *   <li>無有效行程 → 原預約首末日（{@code source = BOOKING} 各列 {@code service_dates}；不含 MODIFICATION）</li>
 *   <li>資料異常（無有效行程也無 BOOKING 列）→ 首末皆 {@code orders.first_service_date}</li>
 * </ol>
 * 兩欄永不 null；依讀取當下的行程狀態，不快照。
 */
@Component
@RequiredArgsConstructor
public class ServicePeriodResolver {

    private final VisitQueryService visitQueryService;
    private final OrderItemRepository orderItemRepository;

    /** 單筆（E2 / E27）：用呼叫端已讀出的有效行程與 order_items，不另查 DB。 */
    public ServiceDateRange resolve(Order order, List<VisitView> effectiveVisits, List<OrderItem> items) {
        LocalDate first = null;
        LocalDate last = null;
        for (VisitView v : effectiveVisits) {
            if (!v.effective()) {
                continue;
            }
            LocalDate d = v.serviceDate();
            first = first == null || d.isBefore(first) ? d : first;
            last = last == null || d.isAfter(last) ? d : last;
        }
        if (first != null) {
            return new ServiceDateRange(first, last);
        }
        return booking(order, items);
    }

    /**
     * 批次（E3 / E4 / E30）：{@code effectiveServiceDateRanges} 1 次；只對不在結果內的訂單以 BOOKING 列補查 1 次（無缺者不查）。
     * 回傳每筆訂單必有值。
     */
    public Map<UUID, ServiceDateRange> resolveAll(Collection<Order> orders) {
        if (orders.isEmpty()) {
            return Map.of();
        }
        Set<UUID> ids = orders.stream().map(Order::getId).collect(Collectors.toSet());
        Map<UUID, ServiceDateRange> out = new HashMap<>(visitQueryService.effectiveServiceDateRanges(ids));
        List<Order> missing = orders.stream().filter(o -> !out.containsKey(o.getId())).toList();
        if (missing.isEmpty()) {
            return out;
        }
        Map<UUID, List<OrderItem>> bookingItems = orderItemRepository.findByOrderIdInAndSource(
                        missing.stream().map(Order::getId).collect(Collectors.toSet()), OrderItemSource.BOOKING).stream()
                .collect(Collectors.groupingBy(OrderItem::getOrderId));
        for (Order o : missing) {
            out.put(o.getId(), booking(o, bookingItems.getOrDefault(o.getId(), List.of())));
        }
        return out;
    }

    /** 原預約首末日（BOOKING 列）；無 BOOKING 列 → 首末皆 first_service_date。 */
    private static ServiceDateRange booking(Order order, List<OrderItem> items) {
        List<LocalDate> dates = items.stream().filter(i -> i.getSource() == OrderItemSource.BOOKING)
                .map(OrderItem::getServiceDates).filter(Objects::nonNull).flatMap(Arrays::stream).filter(Objects::nonNull).toList();
        if (dates.isEmpty()) {
            return new ServiceDateRange(order.getFirstServiceDate(), order.getFirstServiceDate());
        }
        return new ServiceDateRange(dates.stream().min(LocalDate::compareTo).orElseThrow(),
                dates.stream().max(LocalDate::compareTo).orElseThrow());
    }
}
