export type CategorySection = 'income' | 'fixed' | 'variable';

export interface CategoryRecord {
  id: number;
  name: string;
  section: CategorySection;
  groupName: string;
  sortOrder: number;
  monthlyBudget: number;
  defaultMonthlyAmount: number;
  color: string;
  isArchived: boolean;
  icon: string;
  rolloverEnabled?: boolean;
}

export interface TransactionSplitRecord {
  id: number;
  transactionId: number;
  categoryId: number;
  amount: number;
  label: string;
}

export interface TransactionRecord {
  id: number;
  date: string;
  year: number;
  month: number;
  categoryId: number;
  amount: number;
  label: string;
  isMonthlyBase: boolean;
  source: string;
  installmentPlanId: number | null;
  externalHash: string | null;
  accountId?: number | null;
  isInternalTransfer?: boolean;
  linkedTransactionId?: number | null;
  tags?: string[] | null;
  splits?: TransactionSplitRecord[] | null;
  attachmentCount?: number;
}

export interface TransferRuleItem {
  categoryId: number;
  sign: number; // +1 or -1
}

export interface TransferRuleRecord {
  id: number;
  name: string;
  description: string;
  multiplier: number;
  sortOrder: number;
  isActive: boolean;
  items: TransferRuleItem[];
}

export interface InstallmentPlanRecord {
  id: number;
  name: string;
  categoryId: number;
  monthlyAmount: number;
  startYear: number;
  startMonth: number;
  totalMonths: number;
  note: string;
}

export interface AppSettings {
  theme: 'light' | 'dark';
  currency: string;
  activeYear: number;
  ollamaUrl: string;
  ollamaModel: string;
  aiEnabled: boolean;
  autoCheckUpdates: boolean;
  onboarded: boolean;
  displayName: string;
  tourCompleted: boolean;
  autoLockMinutes: number;
  privacyMode: boolean;
  dashboardLayout: string;
}

export interface VaultStatus {
  isEncrypted: boolean;
  isLocked: boolean;
  windowsHelloEnabled: boolean;
  autoLockMinutes: number;
}

export interface DashboardDailyData {
  transactions: TransactionRecord[];
  habitCumulative: number[] | null;
}

export interface CategoryMonthlyCell {
  total: number;
  transactionCount: number;
  hasDetailedTransactions: boolean;
  rolloverCarry?: number;
}

export interface CategoryYearRow {
  category: CategoryRecord;
  months: CategoryMonthlyCell[];
  annualTotal: number;
}

export interface TransferRuleYearRow {
  rule: TransferRuleRecord;
  months: number[];
  annualTotal: number;
}

export interface MonthSummary {
  month: number;
  totalIncome: number;
  totalFixed: number;
  remainingForVariable: number;
  totalVariable: number;
  netSavings: number;
  savingsRatePct: number;
}

export interface YearSnapshot {
  year: number;
  availableYears: number[];
  categories: CategoryRecord[];
  rows: CategoryYearRow[];
  transferRules: TransferRuleYearRow[];
  months: MonthSummary[];
  annual: MonthSummary;
  installments: InstallmentPlanRecord[];
}

export interface BootstrapPayload {
  locked?: boolean;
  vault?: VaultStatus;
  version: string;
  repoUrl: string;
  dbPath: string;
  desktopBudgetPath?: string | null;
  hasCategories?: boolean;
  settings?: AppSettings;
  yearSnapshot?: YearSnapshot;
  recurringGenerated?: number;
}

export interface ExcelImportSummary {
  year: number;
  categoriesCreated: number;
  entriesImported: number;
  transferRulesCreated: number;
  warnings: string[];
}

export interface ParsedQuickEntry {
  amount: number;
  categoryId: number | null;
  categoryName: string;
  label: string;
  date: string;
  usedAi: boolean;
  confidence: number;
  tags?: string[] | null;
}

export interface CsvPreviewRow {
  date: string;
  label: string;
  amount: number;
  isIncome: boolean;
  suggestedCategoryId: number | null;
  suggestedCategoryName: string;
  externalHash: string;
  isDuplicate: boolean;
  suggestedTag?: string | null;
}

export interface RawCsvPreview {
  fileName: string;
  detectedSeparator: string;
  headers: string[];
  sampleRows: string[][];
  totalLines: number;
}

export interface CsvColumnMapping {
  separator: string;
  headerRowIndex: number;
  dateCol: number;
  labelCol: number;
  amountCol: number;
  debitCol: number;
  creditCol: number;
}

export interface OllamaStatus {
  available: boolean;
  url: string;
  selectedModel: string;
  installedModels: string[];
  error: string | null;
}

export interface UpdateCheckResult {
  isInstalled: boolean;
  updateAvailable: boolean;
  currentVersion: string;
  newVersion: string | null;
  releaseNotes: string | null;
  error: string | null;
}

export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
  toolsUsed?: string[];
}

export interface ExcelImportResult {
  cancelled: boolean;
  summary?: ExcelImportSummary;
  settings?: AppSettings;
  snapshot?: YearSnapshot;
}

export interface SavingsGoal {
  id: number;
  name: string;
  icon: string;
  color: string;
  target: number;
  saved: number;
  targetDate: string | null;
  sortOrder: number;
}

export type RecurringFrequency = 'monthly' | 'yearly';

export interface RecurringItem {
  id: number;
  name: string;
  categoryId: number;
  amount: number;
  frequency: RecurringFrequency;
  dayOfMonth: number;
  monthOfYear: number;
  startDate: string;
  isActive: boolean;
  lastGenerated: string | null;
  nextDate?: string | null;
}

export type AccountType = 'checking' | 'joint' | 'savings' | 'investment' | 'cash' | 'loan';

export interface AccountRecord {
  id: number;
  name: string;
  type: AccountType;
  initialBalance: number;
  color: string;
  icon: string;
  isArchived: boolean;
  sortOrder: number;
  currentBalance: number;
}

export interface NetWorthPoint {
  month: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
}

export interface CategorizationRule {
  id: number;
  pattern: string;
  categoryId: number;
  cleanLabel: string;
  tag: string;
  isIncome: boolean;
  hitCount: number;
  isActive: boolean;
}

export interface TagSummary {
  id: number;
  name: string;
  color: string;
  transactionCount: number;
  totalExpense: number;
  totalIncome: number;
}

export interface AttachmentRecord {
  id: number;
  transactionId: number;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  warrantyUntil: string | null;
  createdAt: string;
}

export interface SubscriptionCandidate {
  merchantKey: string;
  displayName: string;
  categoryId: number | null;
  latestAmount: number;
  previousAmount: number;
  annualCost: number;
  occurrences: number;
  lastDate: string;
  hasPriceIncrease: boolean;
  alreadyRecurring: boolean;
}

export interface CashflowForecastDay {
  date: string;
  projectedBalance: number;
  delta: number;
  events: string[];
}

export interface CashflowForecastResult {
  startingBalance: number;
  minBalance: number;
  minBalanceDate: string | null;
  threshold: number;
  belowThreshold: boolean;
  dailyVariableAverage: number;
  days: CashflowForecastDay[];
}

export interface MultiYearSummary {
  year: number;
  totalIncome: number;
  totalFixed: number;
  totalVariable: number;
  netSavings: number;
  savingsRatePct: number;
}

export interface DailyHeatmapPoint {
  date: string;
  amount: number;
  count: number;
}

export interface ReceiptOcrResult {
  amount: number | null;
  date: string | null;
  label: string | null;
  suggestedCategoryId: number | null;
  usedAi: boolean;
}
