import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import Button from '../../components/ui/Button';
import { LoadingBlock, PageContainer, SectionCard } from '../../components/orders/common';
import { INFO_BANNER_STYLE, SUCCESS_TEXT_COLOR } from '../../components/ui/statusTone';
import {
  SELF_PROFILE_QUERY_KEY,
  useSelfProfileQuery,
  useServiceAreasQuery
} from '../../hooks/usePublicProfile';
import {
  saveSelfProfile,
  setProfileVisibility,
  uploadAvatar,
  type ProfileVisibility,
  type SelfProfileView,
  type ServiceArea
} from '../../api/publicProfileApi';
import { getApiError, payloadNumber, payloadString, type ApiError } from '../../api/apiError';
import { errorMessage } from '../../api/errorMessages';
import { codePointLength, stripText } from '../../utils/text';
import { detectImageFormat } from '../../utils/imageFormat';
import { ImageTooLargeError, reencodeAvatarFile } from '../../utils/imageReencode';

const LIMIT = { displayName: 20, bio: 1000, tag: 10, tags: 10, areas: 30 } as const;
const AVATAR_RAW_MAX = 2_097_152;

type Field = 'displayName' | 'bio' | 'tags' | 'serviceAreas';

interface FieldError {
  field: Field;
  index?: number;
  text: string;
}

const MSG = {
  locked: '帳號目前無法變更公開檔案',
  role: '請切換至保母身分',
  notFound: '找不到保母資料',
  busy: '資料已變更，請重新載入',
  incomplete: '請先填寫顯示名稱並儲存',
  avatarType: '僅支援 JPG / PNG',
  avatarSize: '圖片不可超過 2 MB',
  storage: '檔案服務暫時無法使用，請稍後再試'
} as const;

/** 400 `VALIDATION_FAILED`（SP2）→ 欄位文案（SD-SUPPLY §9.5） */
const validationFieldError = (err: ApiError): FieldError | null => {
  const field = payloadString(err, 'field');
  const index = payloadNumber(err, 'index');
  const max = payloadNumber(err, 'max');
  switch (field) {
    case 'displayName':
      return { field, text: max ? '最多 20 字' : '請輸入顯示名稱' };
    case 'bio':
      return { field, text: '最多 1000 字' };
    case 'tags':
      if (index === undefined) return { field, text: '最多 10 個標籤' };
      return { field, index, text: max ? '標籤最多 10 字' : '標籤不可空白' };
    case 'serviceAreas':
      return index === undefined
        ? { field, text: '最多 30 個服務區域' }
        : { field, index, text: '請重新選擇服務區域' };
    default:
      return null;
  }
};

/** SP1 / SP2 / SP4 的頁面層錯誤（SD-SUPPLY §9.5） */
const pageErrorText = (err: ApiError): string => {
  switch (err.code) {
    case 'SUBSCRIPTION_LOCKED':
      return MSG.locked;
    case 'ROLE_MISMATCH':
      return MSG.role;
    case 'NOT_FOUND':
      return MSG.notFound;
    case 'ORDER_BUSY':
      return MSG.busy;
    case 'PROFILE_INCOMPLETE':
      return MSG.incomplete;
    default:
      return errorMessage(err);
  }
};

/** SP3 錯誤 → 頭像欄位文案；回 null 表示屬頁面層（ROLE_MISMATCH / NOT_FOUND / ORDER_BUSY） */
const avatarErrorText = (err: ApiError): string | null => {
  switch (err.code) {
    case 'AVATAR_FILE_TYPE_UNSUPPORTED':
      return MSG.avatarType;
    case 'AVATAR_FILE_TOO_LARGE':
    case 'VALIDATION_FAILED':
      return MSG.avatarSize;
    case 'STORAGE_UNAVAILABLE':
    case 'INTERNAL_ERROR':
      return MSG.storage;
    case 'SUBSCRIPTION_LOCKED':
      return MSG.locked;
    case 'ROLE_MISMATCH':
    case 'NOT_FOUND':
    case 'ORDER_BUSY':
      return null;
    default:
      return errorMessage(err);
  }
};

const len = (v: string) => codePointLength(stripText(v));

const ICON_BUTTON_STYLE: React.CSSProperties = {
  padding: '0.25rem',
  minWidth: 0,
  flexShrink: 0,
  lineHeight: 0
};

/**
 * 保母公開檔案設定（SD-SUPPLY §9.1 `/sitter/profile-settings`；SP1 + SP6 開頁，SP2 整筆儲存、SP3 頭像、SP4 公開 / 隱藏）。
 * 輸入不截斷（SD-FRONTEND-SPEC §2.9）：超過上限時欄位下方立即顯示錯誤並停用儲存。
 */
const SitterProfileSettings: React.FC = () => {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const selfQuery = useSelfProfileQuery();
  const areasQuery = useServiceAreasQuery();
  const self = selfQuery.data;

  const [displayName, setDisplayName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [bio, setBio] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [newTag, setNewTag] = useState('');
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [city, setCity] = useState('');
  const [district, setDistrict] = useState('');
  const [localTagsError, setLocalTagsError] = useState<string | null>(null);
  const [localAreasError, setLocalAreasError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<FieldError | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [visPending, setVisPending] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [avatarPending, setAvatarPending] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // 表單只在「首次載入」與「SP2 儲存成功」時由伺服器資料同步（render 期間「依 props 調整 state」寫法）。
  // SP3 頭像、SP4 公開 / 隱藏的回應也會更新 query 快取，但只影響頭像 / 開關，不得蓋掉未儲存的表單內容
  const [formSyncKey, setFormSyncKey] = useState(0);
  const [syncedKey, setSyncedKey] = useState(-1);
  if (self && syncedKey !== formSyncKey) {
    setSyncedKey(formSyncKey);
    setDisplayName(self.displayName ?? '');
    setBio(self.bio ?? '');
    setTags(self.tags ?? []);
    setAreas(self.serviceAreas ?? []);
  }

  const applyResponse = (view: SelfProfileView) => qc.setQueryData(SELF_PROFILE_QUERY_KEY, view);

  // 前端即時檢查（不截斷）
  const nameLen = len(displayName);
  const nameError =
    nameLen > LIMIT.displayName
      ? '最多 20 字'
      : nameTouched && nameLen === 0
        ? '請輸入顯示名稱'
        : null;
  const bioError = len(bio) > LIMIT.bio ? '最多 1000 字' : null;
  const newTagOver = len(newTag) > LIMIT.tag;
  const tagsCountOver = tags.length > LIMIT.tags;
  const areasCountOver = areas.length > LIMIT.areas;
  const hasClientError =
    nameLen === 0 ||
    nameLen > LIMIT.displayName ||
    !!bioError ||
    tagsCountOver ||
    areasCountOver ||
    tags.some((t) => len(t) > LIMIT.tag || len(t) === 0);

  const serverErrorFor = (field: Field, index?: number) =>
    serverError && serverError.field === field && serverError.index === index
      ? serverError.text
      : null;

  const clearMessages = () => {
    setServerError(null);
    setPageError(null);
    setSuccess(null);
  };

  const addTag = () => {
    const t = stripText(newTag);
    if (!t || newTagOver) return;
    if (tags.length >= LIMIT.tags) {
      setLocalTagsError('最多 10 個標籤');
      return;
    }
    setLocalTagsError(null);
    setServerError(null);
    setTags([...tags, t]);
    setNewTag('');
  };

  const addArea = () => {
    if (!city || !district) return;
    if (areas.length >= LIMIT.areas) {
      setLocalAreasError('最多 30 個服務區域');
      return;
    }
    setLocalAreasError(null);
    setServerError(null);
    if (!areas.some((a) => a.city === city && a.district === district))
      setAreas([...areas, { city, district }]);
    setDistrict('');
  };

  const save = async () => {
    if (saving || hasClientError) return;
    clearMessages();
    setSaving(true);
    try {
      const view = await saveSelfProfile({
        displayName,
        bio: bio === '' ? null : bio,
        tags,
        serviceAreas: areas
      });
      applyResponse(view);
      setFormSyncKey((k) => k + 1);
      setNameTouched(false);
      setSuccess('已儲存');
    } catch (e) {
      const err = getApiError(e);
      if (err.code === 'VALIDATION_FAILED') {
        const fe = validationFieldError(err);
        if (fe) setServerError(fe);
        else setPageError(errorMessage(err));
      } else if (err.code === 'PROFILE_FORBIDDEN_KEYWORD') {
        const field = payloadString(err, 'field');
        const text = `內容含有禁止輸入之文字：${payloadString(err, 'keyword') ?? ''}`;
        if (field === 'displayName' || field === 'bio' || field === 'tags')
          setServerError({ field, index: payloadNumber(err, 'index'), text });
        else setPageError(text);
      } else {
        setPageError(pageErrorText(err));
      }
    } finally {
      setSaving(false);
    }
  };

  const toggleVisibility = async () => {
    if (!self || visPending) return;
    clearMessages();
    const target: ProfileVisibility = self.visibility === 'PUBLIC' ? 'HIDDEN' : 'PUBLIC';
    setVisPending(true);
    try {
      applyResponse(await setProfileVisibility(target));
    } catch (e) {
      // 失敗時切換鈕維持伺服器值（self.visibility 未變）
      setPageError(pageErrorText(getApiError(e)));
    } finally {
      setVisPending(false);
    }
  };

  const onAvatarPick = async (input: HTMLInputElement) => {
    const file = input.files?.[0];
    input.value = '';
    if (!file || avatarPending) return;
    setAvatarError(null);
    clearMessages();
    // 選檔即檢查原檔：格式 → 大小，皆不送出（TS-018 PE-23）
    if (!(await detectImageFormat(file))) {
      setAvatarError(MSG.avatarType);
      return;
    }
    if (file.size > AVATAR_RAW_MAX) {
      setAvatarError(MSG.avatarSize);
      return;
    }
    setAvatarPending(true);
    try {
      let jpeg: File;
      try {
        jpeg = await reencodeAvatarFile(file);
      } catch (e) {
        setAvatarError(e instanceof ImageTooLargeError ? MSG.avatarSize : MSG.avatarType);
        return;
      }
      applyResponse(await uploadAvatar(jpeg));
    } catch (e) {
      const err = getApiError(e);
      const text = avatarErrorText(err);
      if (text) setAvatarError(text);
      else setPageError(pageErrorText(err));
    } finally {
      setAvatarPending(false);
    }
  };

  if (selfQuery.isLoading)
    return (
      <PageContainer testId="sitter-profile-page">
        <h2 style={{ margin: 0 }}>公開檔案設定</h2>
        <LoadingBlock />
      </PageContainer>
    );

  if (selfQuery.error || !self)
    return (
      <PageContainer testId="sitter-profile-page">
        <h2 style={{ margin: 0 }}>公開檔案設定</h2>
        <p role="alert" className="field-error" data-testid="sitter-profile-page-error">
          {pageErrorText(getApiError(selfQuery.error))}
        </p>
        <div className="btn-row">
          <Button type="button" variant="secondary" onClick={() => selfQuery.refetch()}>
            重試
          </Button>
        </div>
      </PageContainer>
    );

  const isPublic = self.visibility === 'PUBLIC';
  const districts = areasQuery.data?.cities.find((c) => c.city === city)?.districts ?? [];
  const areasDisabled = !areasQuery.data;
  const tagsFieldError = localTagsError ?? serverErrorFor('tags');
  const areasFieldError = localAreasError ?? serverErrorFor('serviceAreas');
  const shownNameError = nameError ?? serverErrorFor('displayName');
  const shownBioError = bioError ?? serverErrorFor('bio');

  return (
    <PageContainer testId="sitter-profile-page">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem'
        }}
      >
        <h2 style={{ margin: 0 }}>公開檔案設定</h2>
        <Button
          type="button"
          variant="secondary"
          data-testid="sitter-profile-btn-preview"
          onClick={() => navigate(`/booking/${encodeURIComponent(self.sitterId)}`)}
          style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
        >
          預覽客戶預約畫面
        </Button>
      </div>

      {pageError && (
        <p role="alert" className="field-error" data-testid="sitter-profile-page-error">
          {pageError}
        </p>
      )}
      {success && (
        <p role="status" style={{ margin: 0, color: SUCCESS_TEXT_COLOR, fontWeight: 600 }}>
          {success}
        </p>
      )}

      <SectionCard title="公開 / 隱藏">
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '0.75rem'
          }}
        >
          <span id="sitter-profile-visibility-label" style={{ minWidth: 0 }}>
            在預約頁公開我的檔案
          </span>
          <Button
            type="button"
            role="switch"
            aria-checked={isPublic}
            aria-busy={visPending || undefined}
            aria-labelledby="sitter-profile-visibility-label"
            data-visibility={self.visibility}
            data-testid="sitter-profile-visibility-toggle"
            disabled={visPending}
            onClick={toggleVisibility}
            style={{
              width: 52,
              height: 30,
              padding: 3,
              flexShrink: 0,
              borderRadius: 9999,
              display: 'flex',
              justifyContent: isPublic ? 'flex-end' : 'flex-start',
              alignItems: 'center',
              background: isPublic ? 'var(--color-primary)' : 'var(--color-surface-high)'
            }}
          >
            <span
              aria-hidden="true"
              style={{
                width: 24,
                height: 24,
                borderRadius: '50%',
                background: 'var(--color-surface-lowest)',
                boxShadow: '0 1px 3px rgba(45, 47, 46, 0.2)'
              }}
            />
          </Button>
        </div>
        {!isPublic && (
          <p data-testid="sitter-profile-hidden-hint" role="status" style={INFO_BANNER_STYLE}>
            您的預約頁目前為隱藏
          </p>
        )}
      </SectionCard>

      <SectionCard title="頭像">
        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          {self.avatarUrl ? (
            <img
              src={self.avatarUrl}
              alt="目前頭像"
              data-testid="sitter-profile-avatar-img"
              style={{
                width: 72,
                height: 72,
                borderRadius: '50%',
                objectFit: 'cover',
                flexShrink: 0
              }}
            />
          ) : (
            <div
              data-testid="sitter-profile-avatar-img"
              data-default="true"
              aria-label="預設頭像"
              style={{
                width: 72,
                height: 72,
                borderRadius: '50%',
                flexShrink: 0,
                background: 'var(--color-primary-container)',
                color: 'var(--color-on-primary-container)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                fontWeight: 700,
                fontSize: '1.5rem'
              }}
            >
              {[...(self.displayName ?? '保')][0]}
            </div>
          )}
          <div className="stack" style={{ gap: '0.25rem', minWidth: 0 }}>
            <Button
              type="button"
              variant="secondary"
              disabled={avatarPending}
              onClick={() => avatarInputRef.current?.click()}
              style={{ whiteSpace: 'nowrap' }}
            >
              {avatarPending ? '上傳中…' : '更換頭像'}
            </Button>
            <input
              ref={avatarInputRef}
              id="sitter-profile-input-avatar"
              type="file"
              accept="image/jpeg,image/png"
              data-testid="sitter-profile-input-avatar"
              disabled={avatarPending}
              onChange={(e) => onAvatarPick(e.currentTarget)}
              style={{ display: 'none' }}
            />
            <span className="muted" style={{ fontSize: '0.75rem' }}>
              JPG / PNG，2 MB 以內
            </span>
          </div>
        </div>
        {avatarError && (
          <p role="alert" className="field-error" data-testid="sitter-profile-error-avatar">
            {avatarError}
          </p>
        )}
      </SectionCard>

      <SectionCard title="基本資料">
        <div>
          <label className="field-label" htmlFor="sitter-profile-input-display-name">
            顯示名稱
          </label>
          <input
            id="sitter-profile-input-display-name"
            className="form-input"
            value={displayName}
            aria-invalid={shownNameError ? true : undefined}
            data-testid="sitter-profile-input-display-name"
            onChange={(e) => {
              setDisplayName(e.target.value);
              setNameTouched(true);
              if (serverError?.field === 'displayName') setServerError(null);
            }}
          />
          {shownNameError && (
            <p role="alert" className="field-error" data-testid="sitter-profile-error-displayName">
              {shownNameError}
            </p>
          )}
        </div>
        <div>
          <label className="field-label" htmlFor="sitter-profile-input-bio">
            自我介紹
          </label>
          <textarea
            id="sitter-profile-input-bio"
            className="form-input"
            rows={6}
            value={bio}
            aria-invalid={shownBioError ? true : undefined}
            aria-describedby="sitter-profile-bio-hint"
            data-testid="sitter-profile-input-bio"
            onChange={(e) => {
              setBio(e.target.value);
              if (serverError?.field === 'bio') setServerError(null);
            }}
          />
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              gap: '0.5rem',
              flexWrap: 'wrap'
            }}
          >
            <span
              id="sitter-profile-bio-hint"
              className="muted"
              style={{ fontSize: '0.75rem' }}
              data-testid="sitter-profile-bio-hint"
            >
              建議 100–500 字
            </span>
            <span className="muted" style={{ fontSize: '0.75rem' }}>
              {len(bio)} / {LIMIT.bio}
            </span>
          </div>
          {shownBioError && (
            <p role="alert" className="field-error" data-testid="sitter-profile-error-bio">
              {shownBioError}
            </p>
          )}
        </div>
      </SectionCard>

      <SectionCard title="專長標籤">
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: '0.5rem' }}>
          {tags.map((tag, n) => {
            const rowError = serverErrorFor('tags', n);
            return (
              <li
                key={`${n}-${tag}`}
                data-testid={`sitter-profile-tag-${n}`}
                className="surface-block"
                style={{ padding: '0.5rem 0.75rem' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{tag}</span>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={`移除標籤 ${tag}`}
                    data-testid={`sitter-profile-btn-remove-tag-${n}`}
                    style={ICON_BUTTON_STYLE}
                    onClick={() => {
                      setTags(tags.filter((_, i) => i !== n));
                      setServerError(null);
                      setLocalTagsError(null);
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                </div>
                {rowError && (
                  <p role="alert" className="field-error" data-testid="sitter-profile-error-tags">
                    {rowError}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div>
          <label className="field-label" htmlFor="sitter-profile-input-tag">
            新增標籤（每個最多 10 字，最多 10 個）
          </label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <input
              id="sitter-profile-input-tag"
              className="form-input"
              value={newTag}
              data-testid="sitter-profile-input-tag"
              onChange={(e) => {
                setNewTag(e.target.value);
                setLocalTagsError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  addTag();
                }
              }}
              style={{ flex: 1, minWidth: 0 }}
            />
            <Button
              type="button"
              variant="secondary"
              data-testid="sitter-profile-btn-add-tag"
              disabled={!stripText(newTag) || newTagOver}
              onClick={addTag}
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              新增
            </Button>
          </div>
          {newTagOver && (
            <p role="alert" className="field-error">
              標籤最多 10 字
            </p>
          )}
        </div>
        {(tagsFieldError && serverError?.index === undefined) || tagsCountOver ? (
          <p role="alert" className="field-error" data-testid="sitter-profile-error-tags">
            {tagsCountOver ? '最多 10 個標籤' : tagsFieldError}
          </p>
        ) : null}
      </SectionCard>

      <SectionCard title="服務區域">
        <ul className="stack" style={{ listStyle: 'none', margin: 0, padding: 0, gap: '0.5rem' }}>
          {areas.map((a, n) => {
            const rowError = serverErrorFor('serviceAreas', n);
            return (
              <li
                key={`${n}-${a.city}-${a.district}`}
                data-testid={`sitter-profile-area-${n}`}
                className="surface-block"
                style={{ padding: '0.5rem 0.75rem' }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>
                    {`${a.city}${a.district}`}
                  </span>
                  <Button
                    type="button"
                    variant="secondary"
                    aria-label={`移除服務區域 ${a.city}${a.district}`}
                    data-testid={`sitter-profile-btn-remove-area-${n}`}
                    style={ICON_BUTTON_STYLE}
                    onClick={() => {
                      setAreas(areas.filter((_, i) => i !== n));
                      setServerError(null);
                      setLocalAreasError(null);
                    }}
                  >
                    <X size={16} aria-hidden="true" />
                  </Button>
                </div>
                {rowError && (
                  <p
                    role="alert"
                    className="field-error"
                    data-testid="sitter-profile-error-serviceAreas"
                  >
                    {rowError}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)',
            gap: '0.5rem'
          }}
        >
          <div style={{ minWidth: 0 }}>
            <label className="field-label" htmlFor="sitter-profile-input-city">
              縣市
            </label>
            <select
              id="sitter-profile-input-city"
              className="form-input"
              value={city}
              disabled={areasDisabled}
              data-testid="sitter-profile-input-city"
              onChange={(e) => {
                setCity(e.target.value);
                setDistrict('');
              }}
            >
              <option value="">請選擇</option>
              {(areasQuery.data?.cities ?? []).map((c) => (
                <option key={c.city} value={c.city}>
                  {c.city}
                </option>
              ))}
            </select>
          </div>
          <div style={{ minWidth: 0 }}>
            <label className="field-label" htmlFor="sitter-profile-input-district">
              行政區
            </label>
            <select
              id="sitter-profile-input-district"
              className="form-input"
              value={district}
              disabled={areasDisabled || !city}
              data-testid="sitter-profile-input-district"
              onChange={(e) => setDistrict(e.target.value)}
            >
              <option value="">請選擇</option>
              {districts.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="btn-row">
          <Button
            type="button"
            variant="secondary"
            data-testid="sitter-profile-btn-add-area"
            disabled={!city || !district}
            onClick={addArea}
          >
            新增服務區域
          </Button>
        </div>
        {(areasFieldError && serverError?.index === undefined) || areasCountOver ? (
          <p role="alert" className="field-error" data-testid="sitter-profile-error-serviceAreas">
            {areasCountOver ? '最多 30 個服務區域' : areasFieldError}
          </p>
        ) : null}
      </SectionCard>

      <Button
        type="button"
        className="btn-primary"
        fullWidth
        data-testid="sitter-profile-btn-save"
        disabled={saving || hasClientError}
        onClick={save}
      >
        {saving ? '儲存中…' : '儲存'}
      </Button>
    </PageContainer>
  );
};

export default SitterProfileSettings;
