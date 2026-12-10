import React from 'react';
import StatusChip from './StatusChip';
import { kycStatusLabel } from './statusLabels';
import { kycStatusTone } from './statusTone';

/** 保母認證徽章（SD-TRUST §9.2）：保母端 `sitter-kyc-status-badge`、ADMIN 端 `admin-kyc-sitter-status-badge` 共用 */
const KycStatusBadge: React.FC<{ status: string | null | undefined; testId: string }> = ({
  status,
  testId
}) => (
  <StatusChip
    label={kycStatusLabel(status)}
    tone={kycStatusTone(status)}
    status={status ?? undefined}
    testId={testId}
  />
);

export default KycStatusBadge;
