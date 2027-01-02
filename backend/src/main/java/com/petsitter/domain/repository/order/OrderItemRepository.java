package com.petsitter.domain.repository.order;

import com.petsitter.domain.model.order.OrderItem;
import com.petsitter.domain.model.order.OrderItemSource;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface OrderItemRepository extends JpaRepository<OrderItem, UUID> {

    List<OrderItem> findByOrderIdOrderByCreatedAtAscIdAsc(UUID orderId);

    List<OrderItem> findByOrderIdIn(Collection<UUID> orderIds);

    /** 服務期間 fallback（SD-ORDER §2.4.2 ServicePeriodResolver，M41）：只讀缺有效行程訂單的 BOOKING 列。 */
    List<OrderItem> findByOrderIdInAndSource(Collection<UUID> orderIds, OrderItemSource source);
}
