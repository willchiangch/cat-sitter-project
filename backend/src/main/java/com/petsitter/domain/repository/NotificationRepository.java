package com.petsitter.domain.repository;

import com.petsitter.domain.model.Notification;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

import java.util.UUID;

/** 只供 {@code NotificationService.enqueue} INSERT 與讀取（SD-NOTIFY §3.2）；更新一律為條件式 UPDATE（JDBC）。 */
@Repository
public interface NotificationRepository extends JpaRepository<Notification, UUID> {
}
