package com.petsitter.domain.model.order;

/** 免填原因（ck_orders_questionnaire）；優先序 REGULAR_OWNER > SITTER_LISTED > NO_ACTIVE_QUESTIONS（SD-ORDER §3.4）。 */
public enum QuestionnaireExemptReason {
    REGULAR_OWNER, SITTER_LISTED, NO_ACTIVE_QUESTIONS
}
