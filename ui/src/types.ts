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
}

export interface DashboardDailyData {
  transactions: TransactionRecord[];
  habitCumulative: number[] | null;
}

export interface CategoryMonthlyCell {
  total: number;
  transactionCount: number;
  hasDetailedTransactions: boolean;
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
  version: string;
  repoUrl: string;
  dbPath: string;
  desktopBudgetPath: string | null;
  hasCategories: boolean;
  settings: AppSettings;
  yearSnapshot: YearSnapshot;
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
