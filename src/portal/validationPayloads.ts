import type { PortalInterfaceKind, ValidationIssue } from "./types";
import { PORTAL_INTERFACE_KINDS } from "./types";
import {
  isDeviceCategory,
  isIconKey,
  isNonEmptyString,
  isPort,
  isProtocol,
  isRecord,
  isScheme,
  isUsername,
  sortOrderIssue,
} from "./validationCore";
import {
  accentColorIssue,
  isCidr,
  isHttpPath,
  isHttpUrl,
  isIpv4,
  lineEndpointShapeIssue,
  parseCidr,
  parseIpv4,
  relationColorIssue,
  relationLabelIssues,
} from "./validationFormats";
import type { PortalDhcpRange } from "./types";
import { validatePropertiesPayload } from "./validationProperties";
import {
  ANNOUNCEMENT_MAX_LINES,
  ANNOUNCEMENT_MAX_LINE_LENGTH,
  announcementLines,
} from "./announcement";

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

export function projectIdIssue(input: Record<string, unknown>): ValidationIssue[] {
  if (input.projectId !== undefined && !isPositiveInteger(input.projectId)) {
    return [{ path: "projectId", message: "プロジェクトIDが不正です" }];
  }
  return [];
}

export function validateProjectPayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "プロジェクトの形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  if (!isNonEmptyString(input.name)) {
    issues.push({ path: "name", message: "プロジェクト名は必須です" });
  }
  if (input.title !== undefined && !isNonEmptyString(input.title)) {
    issues.push({ path: "title", message: "タイトルが不正です" });
  }
  if (input.color !== undefined) {
    const colorIssue = accentColorIssue(input.color, "color");
    if (colorIssue) {
      issues.push({
        path: "color",
        message: "プロジェクトの色が不正です",
      });
    }
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  return issues;
}

function announcementIssue(input: Record<string, unknown>): ValidationIssue | null {
  if (input.announcement === undefined || input.announcement === null) {
    return null;
  }
  if (typeof input.announcement !== "string") {
    return { path: "announcement", message: "アナウンスが不正です" };
  }
  // Multi-line (2026-12-22): one announcement per non-empty
  // line, at most five lines of at most 100 characters each.
  const lines = announcementLines(input.announcement);
  if (lines.length > ANNOUNCEMENT_MAX_LINES) {
    return {
      path: "announcement",
      message: `アナウンスは${ANNOUNCEMENT_MAX_LINES}行以内で入力してください`,
    };
  }
  if (lines.some((line) => line.length > ANNOUNCEMENT_MAX_LINE_LENGTH)) {
    return {
      path: "announcement",
      message: `アナウンスは1行${ANNOUNCEMENT_MAX_LINE_LENGTH}文字以内で入力してください`,
    };
  }
  return null;
}

function iconKeyIssue(input: Record<string, unknown>): ValidationIssue | null {
  if (
    input.iconKey !== undefined &&
    input.iconKey !== null &&
    !(typeof input.iconKey === "string" && input.iconKey.trim() === "") &&
    !isIconKey(input.iconKey)
  ) {
    return { path: "iconKey", message: "アイコンが不正です" };
  }
  return null;
}

export function validateNetworkPayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "ネットワークの形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  if (!isNonEmptyString(input.name)) {
    issues.push({ path: "name", message: "ネットワーク名は必須です" });
  }
  if (Object.hasOwn(input, "kind")) {
    issues.push({ path: "kind", message: "ネットワーク種別は廃止されました" });
  }
  const networkIconIssue = iconKeyIssue(input);
  if (networkIconIssue) {
    issues.push(networkIconIssue);
  }
  if (
    input.cidr !== undefined &&
    input.cidr !== null &&
    input.cidr !== "" &&
    (!isNonEmptyString(input.cidr) || !isCidr(input.cidr))
  ) {
    issues.push({ path: "cidr", message: "CIDRの形式が不正です" });
  }
  const accentIssue = accentColorIssue(input.accent, "accent");
  if (accentIssue) {
    issues.push(accentIssue);
  }
  if (input.description !== undefined && !isNullableString(input.description)) {
    issues.push({ path: "description", message: "説明が不正です" });
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  if (input.dhcpRanges !== undefined) {
    issues.push(
      ...validateDhcpRangesPayload(
        input.dhcpRanges,
        typeof input.cidr === "string" ? input.cidr : undefined,
      ),
    );
  }
  const networkSortIssue = sortOrderIssue(input.sortOrder);
  if (networkSortIssue) {
    issues.push(networkSortIssue);
  }
  return issues;
}

export function validateDhcpRangesPayload(
  value: unknown,
  cidr?: string,
): ValidationIssue[] {
  if (!Array.isArray(value)) {
    return [
      { path: "dhcpRanges", message: "DHCP範囲は配列で指定してください" },
    ];
  }
  const issues: ValidationIssue[] = [];
  const parsedCidr = cidr ? parseCidr(cidr) : undefined;
  const cidrLast = parsedCidr
    ? parsedCidr.networkValue + 2 ** (32 - parsedCidr.prefix) - 1
    : undefined;
  const spans: Array<{ start: number; end: number; index: number }> = [];
  value.forEach((item, index) => {
    if (!isRecord(item)) {
      issues.push({
        path: `dhcpRanges[${index}]`,
        message: "DHCP範囲の形式が不正です",
      });
      return;
    }
    const start = typeof item.start === "string" ? parseIpv4(item.start) : undefined;
    const end = typeof item.end === "string" ? parseIpv4(item.end) : undefined;
    if (!start) {
      issues.push({
        path: `dhcpRanges[${index}].start`,
        message: "開始IPの形式が不正です",
      });
    }
    if (!end) {
      issues.push({
        path: `dhcpRanges[${index}].end`,
        message: "終了IPの形式が不正です",
      });
    }
    if (!start || !end) {
      return;
    }
    if (start.value > end.value) {
      issues.push({
        path: `dhcpRanges[${index}]`,
        message: "開始IPが終了IPより後になっています",
      });
      return;
    }
    if (
      parsedCidr &&
      cidrLast !== undefined &&
      (start.value < parsedCidr.networkValue || end.value > cidrLast)
    ) {
      issues.push({
        path: `dhcpRanges[${index}]`,
        message: "DHCP範囲がCIDRの範囲外です",
      });
      return;
    }
    spans.push({ start: start.value, end: end.value, index });
  });
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i].start <= sorted[i - 1].end) {
      issues.push({
        path: `dhcpRanges[${sorted[i].index}]`,
        message: "DHCP範囲が他の範囲と重なっています",
      });
    }
  }
  return issues;
}

export function normalizeDhcpRanges(value: unknown): PortalDhcpRange[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    if (
      isRecord(item) &&
      typeof item.start === "string" &&
      typeof item.end === "string"
    ) {
      return [{ start: item.start.trim(), end: item.end.trim() }];
    }
    return [];
  });
}

export function validateDevicePayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "デバイスの形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  if (!isNonEmptyString(input.hostname)) {
    issues.push({ path: "hostname", message: "ホスト名は必須です" });
  }
  if (input.petname !== undefined && !isNullableString(input.petname)) {
    issues.push({ path: "petname", message: "名前が不正です" });
  }
  if (!isDeviceCategory(input.category)) {
    issues.push({ path: "category", message: "デバイスカテゴリーが不正です" });
  }
  if (input.sshUser !== undefined && !isNullableString(input.sshUser)) {
    issues.push({ path: "sshUser", message: "SSHユーザーが不正です" });
  }
  if (
    input.sshPort !== undefined &&
    input.sshPort !== null &&
    !isPort(input.sshPort)
  ) {
    issues.push({ path: "sshPort", message: "SSHポートが不正です" });
  }
  if (input.sshEnabled !== undefined && typeof input.sshEnabled !== "boolean") {
    issues.push({ path: "sshEnabled", message: "SSHの有効設定が不正です" });
  }
  // SSH on means the maintenance menu offers the built-in
  // terminal, which connects as the ledger user — so the user
  // is required. Only an explicit true triggers this: payloads
  // that omit sshEnabled (ledger YAML, where absent means on)
  // keep importing unchanged.
  if (
    input.sshEnabled === true &&
    (typeof input.sshUser !== "string" || input.sshUser.trim() === "")
  ) {
    issues.push({
      path: "sshUser",
      message: "SSH接続がオンのときはSSHユーザー名が必須です",
    });
  }
  // Legacy sftpEnabled (removed 2026-12-27) is accepted and ignored.
  if (input.monitorEnabled !== undefined && typeof input.monitorEnabled !== "boolean") {
    issues.push({ path: "monitorEnabled", message: "監視の有効設定が不正です" });
  }
  if (
    input.adminWebEnabled !== undefined &&
    typeof input.adminWebEnabled !== "boolean"
  ) {
    issues.push({
      path: "adminWebEnabled",
      message: "管理画面の有効設定が不正です",
    });
  }
  if (
    input.adminWebScheme !== undefined &&
    input.adminWebScheme !== null &&
    input.adminWebScheme !== "http" &&
    input.adminWebScheme !== "https"
  ) {
    issues.push({
      path: "adminWebScheme",
      message: "管理画面のスキームが不正です",
    });
  }
  if (
    input.adminWebPort !== undefined &&
    input.adminWebPort !== null &&
    !isPort(input.adminWebPort)
  ) {
    issues.push({
      path: "adminWebPort",
      message: "管理画面のポートが不正です",
    });
  }
  if (typeof input.meterEnabled !== "boolean") {
    issues.push({ path: "meterEnabled", message: "メーター設定が不正です" });
  }
  if (input.description !== undefined && !isNullableString(input.description)) {
    issues.push({ path: "description", message: "説明が不正です" });
  }
  const deviceAnnouncementIssue = announcementIssue(input);
  if (deviceAnnouncementIssue) {
    issues.push(deviceAnnouncementIssue);
  }
  const deviceIconIssue = iconKeyIssue(input);
  if (deviceIconIssue) {
    issues.push(deviceIconIssue);
  }
  if (input.category === "service" && input.meterEnabled === true) {
    issues.push({
      path: "category",
      message: "サービスカテゴリーはメーターを有効にできません",
    });
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  if (
    input.managementInterfaceId !== undefined &&
    input.managementInterfaceId !== null &&
    !isPositiveInteger(input.managementInterfaceId)
  ) {
    issues.push({
      path: "managementInterfaceId",
      message: "管理インターフェースが不正です",
    });
  }
  if (
    input.jumpDeviceId !== undefined &&
    input.jumpDeviceId !== null &&
    !isPositiveInteger(input.jumpDeviceId)
  ) {
    issues.push({
      path: "jumpDeviceId",
      message: "踏み台デバイスが不正です",
    });
  }
  // Admin-web forward source (2026-12-18): a pair like the
  // service forward source. Omitted keys keep the stored
  // values on update, so the pair check here only fires when
  // both keys are present (the route re-checks the merged
  // state). No exclusion against adminWebPort: that is the
  // device-side port, adminForwardPort wins in the URL.
  if (
    input.adminForwardInterfaceId !== undefined &&
    input.adminForwardInterfaceId !== null &&
    !isPositiveInteger(input.adminForwardInterfaceId)
  ) {
    issues.push({
      path: "adminForwardInterfaceId",
      message: "転送元インターフェースIDが不正です",
    });
  }
  if (
    input.adminForwardPort !== undefined &&
    input.adminForwardPort !== null &&
    !isPort(input.adminForwardPort)
  ) {
    issues.push({
      path: "adminForwardPort",
      message: "転送元ポートは1〜65535で入力してください",
    });
  }
  if (
    Object.hasOwn(input, "adminForwardInterfaceId") &&
    Object.hasOwn(input, "adminForwardPort") &&
    (input.adminForwardInterfaceId == null) !==
      (input.adminForwardPort == null)
  ) {
    issues.push({
      path: "adminForwardPort",
      message:
        "転送元インターフェースと転送元ポートは両方指定してください",
    });
  }
  const deviceSortIssue = sortOrderIssue(input.sortOrder);
  if (deviceSortIssue) {
    issues.push(deviceSortIssue);
  }
  return issues;
}

export function validateInterfacePayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "インターフェースの形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  if (!isPositiveInteger(input.deviceId)) {
    issues.push({ path: "deviceId", message: "デバイスIDが不正です" });
  }
  if (!isNonEmptyString(input.name)) {
    issues.push({ path: "name", message: "インターフェース名は必須です" });
  }
  if (
    input.networkId !== undefined &&
    input.networkId !== null &&
    !isPositiveInteger(input.networkId)
  ) {
    issues.push({ path: "networkId", message: "ネットワークIDが不正です" });
  }
  if (
    input.ip !== undefined &&
    input.ip !== null &&
    input.ip !== "" &&
    (!isNonEmptyString(input.ip) || !isIpv4(input.ip))
  ) {
    issues.push({ path: "ip", message: "IPv4アドレスの形式が不正です" });
  }
  if (input.mac !== undefined && !isNullableString(input.mac)) {
    issues.push({ path: "mac", message: "MACアドレスが不正です" });
  }
  if (
    input.monitorEnabled !== undefined &&
    typeof input.monitorEnabled !== "boolean"
  ) {
    issues.push({ path: "monitorEnabled", message: "監視設定が不正です" });
  }
  if (
    input.kind !== undefined &&
    !PORTAL_INTERFACE_KINDS.includes(input.kind as PortalInterfaceKind)
  ) {
    issues.push({ path: "kind", message: "インターフェース種別が不正です" });
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  return issues;
}

export function validateRelationPayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "関係の形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  const endpoint = (side: "from" | "to", sideLabel: string) => {
    const interfaceId = input[`${side}InterfaceId`];
    const serviceId = input[`${side}ServiceId`];
    const hasInterface = interfaceId !== undefined && interfaceId !== null;
    const hasService = serviceId !== undefined && serviceId !== null;
    if (hasInterface && !isPositiveInteger(interfaceId)) {
      issues.push({
        path: `${side}InterfaceId`,
        message: `${sideLabel}インターフェースIDが不正です`,
      });
    }
    if (hasService && !isPositiveInteger(serviceId)) {
      issues.push({
        path: `${side}ServiceId`,
        message: `${sideLabel}サービスIDが不正です`,
      });
    }
    if (hasInterface && hasService) {
      issues.push({
        path: `${side}ServiceId`,
        message: `${sideLabel}の端点はインターフェースかサービスのどちらか一方です`,
      });
    }
    if (!hasInterface && !hasService) {
      issues.push({
        path: `${side}InterfaceId`,
        message: `${sideLabel}の端点（インターフェースかサービス）を指定してください`,
      });
    }
    return {
      interfaceId: isPositiveInteger(interfaceId) ? interfaceId : null,
      serviceId: isPositiveInteger(serviceId) ? serviceId : null,
    };
  };
  const from = endpoint("from", "関係元");
  const to = endpoint("to", "関係先");
  if (
    from.interfaceId !== null &&
    from.interfaceId === to.interfaceId
  ) {
    issues.push({
      path: "toInterfaceId",
      message: "同じインターフェース自身へ関係は定義できません",
    });
  }
  if (from.serviceId !== null && from.serviceId === to.serviceId) {
    issues.push({
      path: "toServiceId",
      message: "同じサービス自身へ関係は定義できません",
    });
  }
  if (!isNonEmptyString(input.relationName)) {
    issues.push({ path: "relationName", message: "関係名は必須です" });
  }
  issues.push(...relationLabelIssues(input));
  const relationSortIssue = sortOrderIssue(input.sortOrder);
  if (relationSortIssue) {
    issues.push(relationSortIssue);
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  return issues;
}

export function validateRelationNamePayload(
  input: unknown,
): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "関係名の形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  if (!isNonEmptyString(input.name)) {
    issues.push({ path: "name", message: "関係名は必須です" });
  }
  const colorIssue = relationColorIssue(input.color, "color");
  if (colorIssue) {
    issues.push(colorIssue);
  }
  const lineStartIssue = lineEndpointShapeIssue(
    input.lineStart,
    "lineStart",
    "始点の形",
  );
  if (lineStartIssue) {
    issues.push(lineStartIssue);
  }
  const lineEndIssue = lineEndpointShapeIssue(
    input.lineEnd,
    "lineEnd",
    "終点の形",
  );
  if (lineEndIssue) {
    issues.push(lineEndIssue);
  }
  const relationNameSortIssue = sortOrderIssue(input.sortOrder);
  if (relationNameSortIssue) {
    issues.push(relationNameSortIssue);
  }
  return issues;
}

export function validateServicePayload(input: unknown): ValidationIssue[] {
  if (!isRecord(input)) {
    return [{ path: "root", message: "サービスの形式が不正です" }];
  }
  const issues: ValidationIssue[] = [];
  issues.push(...projectIdIssue(input));
  // Device-subordinate services: deviceId is required, so an
  // explicit null is rejected here; omission is judged on
  // the merged state in the route (derived from interfaceId
  // on create, kept on update). interfaceId may be omitted
  // or null; when present each must be a positive integer.
  if (
    input.deviceId === null ||
    (input.deviceId !== undefined &&
      !isPositiveInteger(input.deviceId))
  ) {
    issues.push({
      path: "deviceId",
      message:
        input.deviceId === null
          ? "所属デバイスは必須です"
          : "デバイスIDが不正です",
    });
  }
  if (
    input.interfaceId !== undefined &&
    input.interfaceId !== null &&
    !isPositiveInteger(input.interfaceId)
  ) {
    issues.push({
      path: "interfaceId",
      message: "インターフェースIDが不正です",
    });
  }
  if (!isNonEmptyString(input.petname)) {
    issues.push({ path: "petname", message: "名前は必須です" });
  }
  for (const field of ["description", "iconKey"] as const) {
    if (input[field] !== undefined && !isNullableString(input[field])) {
      issues.push({ path: field, message: `${field}が不正です` });
    }
  }
  const serviceAnnouncementIssue = announcementIssue(input);
  if (serviceAnnouncementIssue) {
    issues.push(serviceAnnouncementIssue);
  }
  for (const field of ["topPath", "monitorPath", "serviceUrl"] as const) {
    if (input[field] !== undefined && !isNullableString(input[field])) {
      issues.push({ path: field, message: `${field}が不正です` });
    }
  }
  if (
    input.monitorEnabled !== undefined &&
    typeof input.monitorEnabled !== "boolean"
  ) {
    issues.push({ path: "monitorEnabled", message: "監視設定が不正です" });
  }
  if (
    input.kind !== undefined &&
    !PORTAL_INTERFACE_KINDS.includes(input.kind as PortalInterfaceKind)
  ) {
    issues.push({ path: "kind", message: "インターフェース種別が不正です" });
  }
  if (input.sshUsername !== undefined && !isNullableString(input.sshUsername)) {
    issues.push({ path: "sshUsername", message: "sshUsernameが不正です" });
  } else if (
    typeof input.sshUsername === "string" &&
    input.sshUsername.trim() !== "" &&
    !isUsername(input.sshUsername.trim())
  ) {
    issues.push({
      path: "sshUsername",
      message: "ユーザー名は英数字と . _ - @ \\ で入力してください",
    });
  }
  if (!isPort(input.port)) {
    issues.push({ path: "port", message: "ポートは1〜65535で入力してください" });
  }
  // Forward source (2026-12-17): forwardInterfaceId and
  // forwardPort are a pair — both set or both null — and
  // mutually exclusive with an explicit serviceUrl. Omitted
  // keys keep the stored values on update, so the pair and
  // exclusion checks here only fire when both keys are present
  // (the route re-checks the merged state).
  if (
    input.forwardInterfaceId !== undefined &&
    input.forwardInterfaceId !== null &&
    !isPositiveInteger(input.forwardInterfaceId)
  ) {
    issues.push({
      path: "forwardInterfaceId",
      message: "転送元インターフェースIDが不正です",
    });
  }
  if (
    input.forwardPort !== undefined &&
    input.forwardPort !== null &&
    !isPort(input.forwardPort)
  ) {
    issues.push({
      path: "forwardPort",
      message: "転送元ポートは1〜65535で入力してください",
    });
  }
  if (
    Object.hasOwn(input, "forwardInterfaceId") &&
    Object.hasOwn(input, "forwardPort") &&
    (input.forwardInterfaceId == null) !== (input.forwardPort == null)
  ) {
    issues.push({
      path: "forwardPort",
      message: "転送元インターフェースと転送元ポートは両方指定してください",
    });
  }
  if (
    typeof input.serviceUrl === "string" &&
    input.serviceUrl.trim() !== "" &&
    (input.forwardInterfaceId != null || input.forwardPort != null)
  ) {
    issues.push({
      path: "serviceUrl",
      message: "サービスURLと転送元は同時に指定できません",
    });
  }
  if (!isProtocol(input.protocol)) {
    issues.push({ path: "protocol", message: "プロトコルが不正です" });
  }
  if (!isScheme(input.scheme)) {
    issues.push({ path: "scheme", message: "スキームが不正です" });
  }
  for (const field of ["topPath", "monitorPath"] as const) {
    const value = input[field];
    if (
      typeof value === "string" &&
      value.trim() !== "" &&
      !isHttpPath(value)
    ) {
      issues.push({ path: field, message: `${field}は / から入力してください` });
    }
  }
  if (
    typeof input.serviceUrl === "string" &&
    input.serviceUrl.trim() !== "" &&
    !isHttpUrl(input.serviceUrl)
  ) {
    issues.push({
      path: "serviceUrl",
      message: "サービスURLはHTTPまたはHTTPSで入力してください",
    });
  }
  if (Object.hasOwn(input, "properties")) {
    issues.push(...validatePropertiesPayload(input.properties));
  }
  if (Object.hasOwn(input, "instructionProperties")) {
    issues.push(
      ...validatePropertiesPayload(input.instructionProperties),
    );
  }
  const serviceSortIssue = sortOrderIssue(input.sortOrder);
  if (serviceSortIssue) {
    issues.push(serviceSortIssue);
  }
  return issues;
}
