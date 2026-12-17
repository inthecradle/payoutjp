import type { PayoutJpError } from "@payoutjp/core";
import { CliInputError } from "./io.js";

const remediationByCode: Readonly<Record<PayoutJpError["code"], string>> = Object.freeze({
  PJP_INPUT_INVALID: "Check that the input is UTF-8 JSON matching the Bank destination contract.",
  PJP_CONFIG_INVALID: "Check command options and payoutjp.config.yml against the CLI contract.",
  PJP_PROFILE_INVALID: "Check the selected local Profile JSON and its rule parameters.",
  PJP_PROFILE_NOT_FOUND: "Supply --profile or embed an available profileId in the request.",
  PJP_PROFILE_STATUS_NOT_ALLOWED: "Pass --experimental only after reviewing the Profile status.",
  PJP_RULE_DUPLICATE: "Remove duplicate RuleId registrations.",
  PJP_RULE_UNKNOWN: "Use only rules supported by the Bank package.",
  PJP_RULE_PARAMS_INVALID: "Correct the selected Profile rule parameters.",
  PJP_REGISTRY_INVALID: "Check the selected local Registry JSON and provenance envelope.",
  PJP_REGISTRY_NOT_FOUND: "Configure the exact Registry version pinned by the Profile.",
  PJP_REGISTRY_DIGEST_MISMATCH: "Restore the immutable Registry snapshot matching its digest.",
  PJP_INTERNAL_INVARIANT: "Report this deterministic internal failure without including raw input.",
});

const japaneseRemediationByCode: Readonly<Record<PayoutJpError["code"], string>> = Object.freeze({
  PJP_INPUT_INVALID: "入力ファイル・文字コード・列対応を確認して再実行してください。",
  PJP_CONFIG_INVALID: "コマンド引数と payoutjp.config.yml の設定内容を確認してください。",
  PJP_PROFILE_INVALID: "指定したローカル Profile JSON とルール設定を確認してください。",
  PJP_PROFILE_NOT_FOUND: "--profile を指定するか、入力データ内の profileId を確認してください。",
  PJP_PROFILE_STATUS_NOT_ALLOWED:
    "実験的 Profile の内容を確認した上で --experimental を指定してください。",
  PJP_RULE_DUPLICATE: "重複している RuleId 登録を解消してください。",
  PJP_RULE_UNKNOWN: "Bank パッケージで対応しているルール ID のみを使用してください。",
  PJP_RULE_PARAMS_INVALID: "選択した Profile のルールパラメータを修正してください。",
  PJP_REGISTRY_INVALID: "ローカル Registry JSON と出所メタデータ（envelope）を確認してください。",
  PJP_REGISTRY_NOT_FOUND: "Profile が参照する正確な版のローカル Registry を設定してください。",
  PJP_REGISTRY_DIGEST_MISMATCH:
    "SHA-256 ダイジェストが一致する元の Registry スナップショットを復元してください。",
  PJP_INTERNAL_INVARIANT: "生データを含めずにこの内部エラーを報告してください。",
});

const japaneseReasonGuidance: Readonly<Record<string, string>> = Object.freeze({
  invalid_utf8:
    "UTF-8 として解釈できないバイト列が含まれています。Shift_JIS（CP932）の CSV は --encoding cp932 を明示してください。",
  invalid_cp932:
    "CP932（Shift_JIS）として解釈できないバイト列が含まれています。ファイルの文字コードを確認してください。",
  csv_syntax: "CSV の引用符または構文が破損しています。元データの出力形式を確認してください。",
  header_mapping: "CSV ヘッダーと列マッピング（columns / ignoreColumns）の対応を確認してください。",
  duplicate_header: "CSV ヘッダーに重複した列名があります。重複を解消してください。",
  empty_or_large_batch: "データ行が空か、件数上限（100,000件）を超えています。",
  batch_size: "バッチ件数が上限（100,000件）を超えているか、データが空です。",
  size_limit: "入力サイズが上限（50 MiB）を超えています。",
  size_or_file_type: "通常ファイルであり、サイズが上限（50 MiB）以内であることを確認してください。",
  record_size: "1レコード（64 KiB）または1項目（8 KiB）のサイズ上限を超えています。",
  field_size: "項目サイズが上限（8 KiB）を超えています。",
  finding_limit: "指摘件数が上限（100,000件）を超えました。",
  input_format_required:
    "標準入力や拡張子不明の入力では --input-format json|csv を明示してください。",
  output_exists:
    "出力先ファイルが既に存在します。audit レポートを上書きするには --overwrite-report を指定してください。",
  output_overlaps_source: "入力・設定・列対応・Profile・Registry と同じ場所へは出力できません。",
  invalid_or_duplicate_id:
    "--id-policy input 使用時は全行に一意かつ非機密な ID（128文字以内）が必要です。",
  init_requires_new_directory: "init にはまだ存在しない新しいディレクトリを指定してください。",
});

/** Formats a privacy-safe diagnostic message without echoing raw user input or parser excerpts. */
export function formatSafeError(
  error: PayoutJpError,
  path: string,
  locale: "en" | "ja" = "en",
): string {
  const base = `${error.code}: ${error.message}\nPath: ${JSON.stringify(path)}\nRemediation: ${remediationByCode[error.code]}\n`;
  const detail =
    error instanceof CliInputError ? `Reason: ${error.reason}\nField: ${error.field}\n` : "";
  if (locale !== "ja") {
    return base + detail;
  }
  const localized =
    (error instanceof CliInputError ? japaneseReasonGuidance[error.reason] : undefined) ??
    japaneseRemediationByCode[error.code];
  return `${base}${detail}確認: ${localized}\n`;
}
