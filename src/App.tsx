import React, { useCallback, useEffect, useMemo, useState } from "react";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { motion } from "framer-motion";
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  Download,
  FileText,
  Mail,
  Pencil,
  Plus,
  Smartphone,
  Trash2,
  UserCircle2,
  Users,
} from "lucide-react";
import { BarChart, Bar, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

const STORAGE_KEY = "ccc-timesheet-production-v1";
const PAY_PERIOD_ANCHOR = "2026-01-04";
const OFFICE_EMAIL = "office@centralcable.on.ca";
const COMPANY_NAME = "Central Cable Contractors";
const APP_NAME = "CCC Timesheet";
const APP_SHORT_NAME = "CCC Time";
const THEME_COLOR = "#111111";

const COMPANIES = [
  "Agilis Networks",
  "Belanger Construction",
  "Bob's Service Center",
  "Pioneer",
  "Fisher Wavy",
  "Ethier Sand and Gravel",
  "Vianet",
  "Nickel City Comm",
  "Sunwire",
  "Light Stream",
  "Other",
] as const;

type AppTab = "summary" | "period" | "profile" | "report" | "company" | "new";
type SetupMode = "select" | "add";
type EmployeeStatus = "Active" | "Inactive";

type Employee = {
  id: number;
  name: string;
  role: string;
  phone: string;
  email: string;
  trade: string;
  crew: string;
  status: EmployeeStatus;
  photoUrl: string;
};

type Entry = {
  id: number;
  date: string;
  employeeId: number;
  employeeName: string;
  company: string;
  customCompany: string;
  job: string;
  note: string;
  start: string;
  end: string;
  lunchMinutes: string;
  breakfastAllowance: boolean;
  lunchAllowance: boolean;
  dinnerAllowance: boolean;
};

type EntryForm = {
  id?: number;
  date: string;
  employeeIds: number[];
  company: string;
  customCompany: string;
  job: string;
  note: string;
  start: string;
  end: string;
  lunchMinutes: string;
  breakfastAllowance: boolean;
  lunchAllowance: boolean;
  dinnerAllowance: boolean;
};

type PersistedState = {
  employees: Employee[];
  entries: Entry[];
  selectedEmployeeId: number;
};

type DaySummary = {
  dateKey: string;
  label: string;
  sublabel: string;
  total: number;
  entries: Entry[];
};

type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const EMPTY_EMPLOYEE: Omit<Employee, "id"> = {
  name: "",
  role: "",
  phone: "",
  email: "",
  trade: "",
  crew: COMPANY_NAME,
  status: "Active",
  photoUrl: "",
};

function createEmptyForm(selectedEmployeeId?: number): EntryForm {
  return {
    date: new Date().toISOString().slice(0, 10),
    employeeIds: selectedEmployeeId ? [selectedEmployeeId] : [],
    company: "",
    customCompany: "",
    job: "",
    note: "",
    start: "07:00",
    end: "15:30",
    lunchMinutes: "30",
    breakfastAllowance: false,
    lunchAllowance: false,
    dinnerAllowance: false,
  };
}

function calcHours(start: string, end: string, lunchMinutes: string | number = 0) {
  if (!start || !end) return 0;
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  const workedMinutes = eh * 60 + em - (sh * 60 + sm) - Number(lunchMinutes || 0);
  return Math.max(0, Math.round((workedMinutes / 60) * 100) / 100);
}

function formatDate(dateStr: string) {
  if (!dateStr) return "";
  return new Date(`${dateStr}T12:00:00`).toLocaleDateString("en-CA", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function formatShortDay(date: Date) {
  return date.toLocaleDateString("en-CA", { weekday: "short" });
}

function formatMonthDay(date: Date) {
  return date.toLocaleDateString("en-CA", { month: "short", day: "numeric" });
}

function getResolvedCompany(item: Pick<Entry, "company" | "customCompany"> | Pick<EntryForm, "company" | "customCompany">) {
  if (item.company === "Other") return item.customCompany.trim() || "Other";
  return item.company || "Unassigned";
}

function getMealAllowanceSummary(item: Pick<Entry, "breakfastAllowance" | "lunchAllowance" | "dinnerAllowance">) {
  const meals: string[] = [];
  if (item.breakfastAllowance) meals.push("Breakfast");
  if (item.lunchAllowance) meals.push("Lunch");
  if (item.dinnerAllowance) meals.push("Dinner");
  return meals.length ? meals.join(", ") : "None";
}

function sortEntriesNewest(a: Entry, b: Entry) {
  return `${b.date}T${b.start}`.localeCompare(`${a.date}T${a.start}`);
}

function getPayPeriodStart(date: Date) {
  const anchor = new Date(`${PAY_PERIOD_ANCHOR}T12:00:00`);
  const target = new Date(date);
  target.setHours(12, 0, 0, 0);
  const diffDays = Math.floor((target.getTime() - anchor.getTime()) / 86400000);
  const periodIndex = Math.floor(diffDays / 14);
  const start = new Date(anchor);
  start.setDate(anchor.getDate() + periodIndex * 14);
  start.setHours(0, 0, 0, 0);
  return start;
}

function safeLoadState(): PersistedState | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedState;
    if (!Array.isArray(parsed?.employees) || !Array.isArray(parsed?.entries)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function readFileAsDataUrl(file?: File): Promise<string | null> {
  return new Promise((resolve) => {
    if (!file) return resolve(null);
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

function downloadBlob(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function createSvgIconDataUrl() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
      <rect width="512" height="512" rx="96" fill="#111111"/>
      <rect x="36" y="36" width="440" height="440" rx="84" fill="#f97316"/>
      <rect x="82" y="92" width="348" height="328" rx="32" fill="#ffffff"/>
      <rect x="110" y="128" width="292" height="36" rx="12" fill="#111111"/>
      <rect x="110" y="190" width="126" height="34" rx="10" fill="#f97316"/>
      <rect x="250" y="190" width="152" height="34" rx="10" fill="#111111" opacity="0.15"/>
      <rect x="110" y="246" width="292" height="22" rx="8" fill="#111111" opacity="0.12"/>
      <rect x="110" y="286" width="292" height="22" rx="8" fill="#111111" opacity="0.12"/>
      <rect x="110" y="326" width="176" height="22" rx="8" fill="#111111" opacity="0.12"/>
      <circle cx="364" cy="336" r="44" fill="#111111"/>
      <path d="M342 336h44M364 314v44" stroke="#ffffff" stroke-width="14" stroke-linecap="round"/>
    </svg>
  `;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function Card({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`rounded-2xl border border-neutral-200 bg-white ${className}`}>{children}</div>;
}

function CardHeader({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`p-4 ${className}`}>{children}</div>;
}

function CardTitle({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`text-base font-semibold ${className}`}>{children}</div>;
}

function CardContent({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`p-4 ${className}`}>{children}</div>;
}

function Button({
  className = "",
  variant = "default",
  size = "default",
  type = "button",
  disabled,
  onClick,
  children,
}: {
  className?: string;
  variant?: "default" | "secondary" | "outline";
  size?: "default" | "sm";
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  children: React.ReactNode;
}) {
  const base = "inline-flex items-center justify-center rounded-xl font-medium transition disabled:cursor-not-allowed disabled:opacity-50";
  const sizes = size === "sm" ? "h-9 px-3 text-sm" : "h-10 px-4 text-sm";
  const variants =
    variant === "outline"
      ? "border border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-50"
      : variant === "secondary"
        ? "bg-neutral-100 text-neutral-800 hover:bg-neutral-200"
        : "bg-neutral-900 text-white hover:bg-neutral-800";
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={`${base} ${sizes} ${variants} ${className}`}>
      {children}
    </button>
  );
}

function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  const { className = "", ...rest } = props;
  return <input {...rest} className={`mt-1 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm outline-none ring-0 focus:border-neutral-500 ${className}`} />;
}

function Label({ children }: { children: React.ReactNode }) {
  return <label className="text-sm font-medium text-neutral-800">{children}</label>;
}

function Badge({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <span className={`inline-flex items-center rounded-full bg-neutral-100 px-2.5 py-1 text-xs font-medium text-neutral-800 ${className}`}>{children}</span>;
}

function ScrollArea({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`overflow-y-auto ${className}`}>{children}</div>;
}

function Tabs({ children }: { value: string; onValueChange: (value: string) => void; children: React.ReactNode }) {
  return <div>{children}</div>;
}

function TabsList({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={className}>{children}</div>;
}

function TabsTrigger({
  value,
  activeValue,
  onSelect,
  className = "",
  children,
}: {
  value: string;
  activeValue: string;
  onSelect: (value: string) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const active = activeValue === value;
  return (
    <button
      type="button"
      onClick={() => onSelect(value)}
      className={`h-10 px-3 text-sm font-medium transition ${active ? "bg-black text-white" : "text-neutral-600 hover:bg-neutral-100"} ${className}`}
    >
      {children}
    </button>
  );
}

function TabsContent({ value, activeValue, className = "", children }: { value: string; activeValue: string; className?: string; children: React.ReactNode }) {
  if (value !== activeValue) return null;
  return <div className={className}>{children}</div>;
}

function SectionCard({ title, icon, children }: { title?: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <Card className="rounded-2xl border-0 bg-white shadow-md">
      {(title || icon) && (
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            {icon}
            {title}
          </CardTitle>
        </CardHeader>
      )}
      <CardContent className={title || icon ? "pt-0" : "p-4"}>{children}</CardContent>
    </Card>
  );
}

function MetricTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-neutral-100 p-3 shadow-sm">
      <p className="text-xs text-neutral-500">{label}</p>
      <p className="mt-1 text-xl font-semibold text-neutral-900">{value}</p>
    </div>
  );
}

export default function CCCApp() {
  const persisted = useMemo(() => safeLoadState(), []);

  const [tab, setTab] = useState<AppTab>("summary");
  const [employees, setEmployees] = useState<Employee[]>(persisted?.employees ?? []);
  const [entries, setEntries] = useState<Entry[]>(persisted?.entries ?? []);
  const [selectedEmployeeId, setSelectedEmployeeId] = useState<number>(persisted?.selectedEmployeeId ?? 0);
  const [entrySetupMode, setEntrySetupMode] = useState<SetupMode>("select");
  const [newEmployee, setNewEmployee] = useState<Omit<Employee, "id">>(EMPTY_EMPLOYEE);
  const [form, setForm] = useState<EntryForm>(createEmptyForm());
  const [formError, setFormError] = useState("");
  const [payPeriodOffset, setPayPeriodOffset] = useState(0);
  const [lastExportedFileName, setLastExportedFileName] = useState("");
  const [installPromptEvent, setInstallPromptEvent] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showInstallHelp, setShowInstallHelp] = useState(false);
  const [editingEntryId, setEditingEntryId] = useState<number | null>(null);

  const hasEmployees = employees.length > 0;

  useEffect(() => {
    if (typeof window === "undefined") return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ employees, entries, selectedEmployeeId } satisfies PersistedState)
    );
  }, [employees, entries, selectedEmployeeId]);

  useEffect(() => {
    if (employees.length > 0 && !employees.some((employee) => employee.id === selectedEmployeeId)) {
      setSelectedEmployeeId(employees[0].id);
    }
    if (employees.length === 0 && selectedEmployeeId !== 0) {
      setSelectedEmployeeId(0);
    }
  }, [employees, selectedEmployeeId]);

  useEffect(() => {
    if (!hasEmployees) {
      setEntrySetupMode("add");
      setTab("profile");
    }
  }, [hasEmployees]);

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;

    const iconHref = createSvgIconDataUrl();
    const manifest = {
      name: APP_NAME,
      short_name: APP_SHORT_NAME,
      description: "CCC employee timesheets, payroll export, and meal allowance tracking.",
      start_url: ".",
      scope: ".",
      display: "standalone",
      background_color: "#fff7ed",
      theme_color: THEME_COLOR,
      orientation: "portrait",
      icons: [
        { src: iconHref, sizes: "192x192", type: "image/svg+xml", purpose: "any" },
        { src: iconHref, sizes: "512x512", type: "image/svg+xml", purpose: "any" },
      ],
    };

    const manifestBlob = new Blob([JSON.stringify(manifest)], { type: "application/manifest+json" });
    const manifestUrl = URL.createObjectURL(manifestBlob);

    const manifestLink = document.createElement("link");
    manifestLink.rel = "manifest";
    manifestLink.href = manifestUrl;
    document.head.appendChild(manifestLink);

    const themeMeta = document.createElement("meta");
    themeMeta.name = "theme-color";
    themeMeta.content = THEME_COLOR;
    document.head.appendChild(themeMeta);

    const mobileCapable = document.createElement("meta");
    mobileCapable.name = "apple-mobile-web-app-capable";
    mobileCapable.content = "yes";
    document.head.appendChild(mobileCapable);

    const mobileStatusBar = document.createElement("meta");
    mobileStatusBar.name = "apple-mobile-web-app-status-bar-style";
    mobileStatusBar.content = "black-translucent";
    document.head.appendChild(mobileStatusBar);

    const mobileTitle = document.createElement("meta");
    mobileTitle.name = "apple-mobile-web-app-title";
    mobileTitle.content = APP_SHORT_NAME;
    document.head.appendChild(mobileTitle);

    const appleTouchIcon = document.createElement("link");
    appleTouchIcon.rel = "apple-touch-icon";
    appleTouchIcon.href = iconHref;
    document.head.appendChild(appleTouchIcon);

    document.title = APP_NAME;

    const swSource = `
      const CACHE_NAME = 'ccc-timesheet-cache-v1';
      self.addEventListener('install', (event) => {
        self.skipWaiting();
        event.waitUntil(caches.open(CACHE_NAME));
      });
      self.addEventListener('activate', (event) => {
        event.waitUntil(
          caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))))
            .then(() => self.clients.claim())
        );
      });
      self.addEventListener('fetch', (event) => {
        if (event.request.method !== 'GET') return;
        event.respondWith(
          caches.match(event.request).then((cached) => {
            const fetchPromise = fetch(event.request)
              .then((response) => {
                if (response && response.ok && event.request.url.startsWith(self.location.origin)) {
                  const clone = response.clone();
                  caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
                }
                return response;
              })
              .catch(() => cached);
            return cached || fetchPromise;
          })
        );
      });
    `;

    let swUrl: string | null = null;
    if ("serviceWorker" in navigator) {
      const swBlob = new Blob([swSource], { type: "text/javascript" });
      swUrl = URL.createObjectURL(swBlob);
      navigator.serviceWorker.register(swUrl).catch(() => undefined);
    }

    const standaloneNow = window.matchMedia?.("(display-mode: standalone)")?.matches || (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    setIsStandalone(Boolean(standaloneNow));

    const beforeInstallHandler = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as BeforeInstallPromptEvent);
    };

    const appInstalledHandler = () => {
      setInstallPromptEvent(null);
      setIsStandalone(true);
      setShowInstallHelp(false);
    };

    window.addEventListener("beforeinstallprompt", beforeInstallHandler);
    window.addEventListener("appinstalled", appInstalledHandler);

    return () => {
      window.removeEventListener("beforeinstallprompt", beforeInstallHandler);
      window.removeEventListener("appinstalled", appInstalledHandler);
      document.head.removeChild(manifestLink);
      document.head.removeChild(themeMeta);
      document.head.removeChild(mobileCapable);
      document.head.removeChild(mobileStatusBar);
      document.head.removeChild(mobileTitle);
      document.head.removeChild(appleTouchIcon);
      URL.revokeObjectURL(manifestUrl);
      if (swUrl) URL.revokeObjectURL(swUrl);
    };
  }, []);

  const selectedEmployee = useMemo(
    () => employees.find((employee) => employee.id === selectedEmployeeId),
    [employees, selectedEmployeeId]
  );

  const payPeriodData = useMemo(() => {
    const currentStart = getPayPeriodStart(new Date());
    const periodStart = new Date(currentStart);
    periodStart.setDate(currentStart.getDate() + payPeriodOffset * 14);

    const days: DaySummary[] = Array.from({ length: 14 }, (_, index) => {
      const day = new Date(periodStart);
      day.setDate(periodStart.getDate() + index);
      const dateKey = day.toISOString().slice(0, 10);
      const dayEntries = entries.filter((entry) => entry.date === dateKey).sort(sortEntriesNewest);
      return {
        dateKey,
        label: formatShortDay(day),
        sublabel: formatMonthDay(day),
        total: dayEntries.reduce((sum, entry) => sum + calcHours(entry.start, entry.end, entry.lunchMinutes), 0),
        entries: dayEntries,
      };
    });

    const periodTotal = days.reduce((sum, day) => sum + day.total, 0);
    const employeeTotals = employees
      .map((employee) => ({
        id: employee.id,
        name: employee.name,
        hours: days.reduce((sum, day) => {
          const value = day.entries
            .filter((entry) => entry.employeeId === employee.id)
            .reduce((inner, entry) => inner + calcHours(entry.start, entry.end, entry.lunchMinutes), 0);
          return sum + value;
        }, 0),
      }))
      .filter((item) => item.hours > 0)
      .sort((a, b) => b.hours - a.hours);

    const companyTotals = Object.entries(
      days.flatMap((day) => day.entries).reduce<Record<string, number>>((acc, entry) => {
        const key = getResolvedCompany(entry);
        acc[key] = (acc[key] || 0) + calcHours(entry.start, entry.end, entry.lunchMinutes);
        return acc;
      }, {})
    ).sort((a, b) => b[1] - a[1]);

    const mealAllowanceTotals = days.flatMap((day) => day.entries).reduce(
      (acc, entry) => {
        if (entry.breakfastAllowance) acc.breakfast += 1;
        if (entry.lunchAllowance) acc.lunch += 1;
        if (entry.dinnerAllowance) acc.dinner += 1;
        return acc;
      },
      { breakfast: 0, lunch: 0, dinner: 0 }
    );

    return {
      periodStart,
      periodEnd: new Date(`${days[13].dateKey}T12:00:00`),
      days,
      periodTotal,
      employeeTotals,
      companyTotals,
      mealAllowanceTotals,
    };
  }, [employees, entries, payPeriodOffset]);

  const chartData = useMemo(() => payPeriodData.days.map((day) => ({ date: day.label, hours: day.total })), [payPeriodData.days]);
  const summaryEntries = useMemo(() => [...entries].sort(sortEntriesNewest), [entries]);

  const updateEmployeeField = useCallback((field: keyof Employee, value: string) => {
    setEmployees((current) =>
      current.map((employee) => (employee.id === selectedEmployeeId ? { ...employee, [field]: value } : employee))
    );
  }, [selectedEmployeeId]);

  const toggleEmployeeSelection = useCallback((employeeId: number) => {
    setForm((current) => ({
      ...current,
      employeeIds: current.employeeIds.includes(employeeId)
        ? current.employeeIds.filter((id) => id !== employeeId)
        : [...current.employeeIds, employeeId],
    }));
    setFormError("");
  }, []);

  const openNewEntry = useCallback((mode: SetupMode) => {
    setEntrySetupMode(mode);
    setFormError("");
    setEditingEntryId(null);
    setForm(mode === "add" ? createEmptyForm() : createEmptyForm(selectedEmployeeId || undefined));
    if (mode === "add") setNewEmployee(EMPTY_EMPLOYEE);
    setTab("new");
  }, [selectedEmployeeId]);

  const handleInstall = useCallback(async () => {
    if (installPromptEvent) {
      await installPromptEvent.prompt();
      await installPromptEvent.userChoice.catch(() => undefined);
      setInstallPromptEvent(null);
      return;
    }
    setShowInstallHelp(true);
  }, [installPromptEvent]);

  function addEmployeeFromForm(payload: Omit<Employee, "id">) {
    if (!payload.name.trim()) return null;
    const id = employees.length ? Math.max(...employees.map((employee) => employee.id)) + 1 : 1;
    const created: Employee = {
      id,
      ...payload,
      name: payload.name.trim(),
      role: payload.role || "Employee",
      crew: payload.crew || COMPANY_NAME,
      status: payload.status || "Active",
    };
    setEmployees((current) => [...current, created]);
    setSelectedEmployeeId(id);
    return created;
  }

  async function handleNewEmployeePhotoUpload(file?: File) {
    const photoUrl = await readFileAsDataUrl(file);
    if (!photoUrl) return;
    setNewEmployee((current) => ({ ...current, photoUrl }));
  }

  async function handleProfilePhotoUpload(employeeId: number, file?: File) {
    const photoUrl = await readFileAsDataUrl(file);
    if (!photoUrl) return;
    setEmployees((current) => current.map((employee) => (employee.id === employeeId ? { ...employee, photoUrl } : employee)));
  }

  function startEntryFromNewProfile() {
    const created = addEmployeeFromForm(newEmployee);
    if (!created) {
      setFormError("Enter the employee name before continuing.");
      return;
    }
    setNewEmployee(EMPTY_EMPLOYEE);
    setSelectedEmployeeId(created.id);
    setEntrySetupMode("select");
    setForm(createEmptyForm(created.id));
    setTab("new");
  }

  function editEntry(entry: Entry) {
    setEditingEntryId(entry.id);
    setEntrySetupMode("select");
    setForm({
      id: entry.id,
      date: entry.date,
      employeeIds: [entry.employeeId],
      company: entry.company,
      customCompany: entry.customCompany,
      job: entry.job,
      note: entry.note,
      start: entry.start,
      end: entry.end,
      lunchMinutes: entry.lunchMinutes,
      breakfastAllowance: entry.breakfastAllowance,
      lunchAllowance: entry.lunchAllowance,
      dinnerAllowance: entry.dinnerAllowance,
    });
    setFormError("");
    setTab("new");
  }

  function deleteEntry(entryId: number) {
    setEntries((current) => current.filter((entry) => entry.id !== entryId));
  }

  function saveEntry() {
    if (!form.employeeIds.length) {
      setFormError("Select at least one employee.");
      return;
    }
    if (!form.company) {
      setFormError("Select a company.");
      return;
    }
    if (form.company === "Other" && !form.customCompany.trim()) {
      setFormError("Enter the company name for Other.");
      return;
    }
    if (!form.job.trim()) {
      setFormError("Enter the work performed.");
      return;
    }

    if (editingEntryId) {
      const employee = employees.find((item) => item.id === form.employeeIds[0]);
      if (!employee) return;
      setEntries((current) =>
        current
          .map((entry) =>
            entry.id === editingEntryId
              ? {
                  ...entry,
                  date: form.date,
                  employeeId: employee.id,
                  employeeName: employee.name,
                  company: form.company,
                  customCompany: form.customCompany,
                  job: form.job.trim(),
                  note: form.note.trim(),
                  start: form.start,
                  end: form.end,
                  lunchMinutes: form.lunchMinutes,
                  breakfastAllowance: form.breakfastAllowance,
                  lunchAllowance: form.lunchAllowance,
                  dinnerAllowance: form.dinnerAllowance,
                }
              : entry
          )
          .sort(sortEntriesNewest)
      );
      setEditingEntryId(null);
      setForm(createEmptyForm(employee.id));
      setFormError("");
      setTab("summary");
      return;
    }

    const createdEntries: Entry[] = employees
      .filter((employee) => form.employeeIds.includes(employee.id))
      .map((employee, index) => ({
        id: Date.now() + index,
        date: form.date,
        employeeId: employee.id,
        employeeName: employee.name,
        company: form.company,
        customCompany: form.customCompany,
        job: form.job.trim(),
        note: form.note.trim(),
        start: form.start,
        end: form.end,
        lunchMinutes: form.lunchMinutes,
        breakfastAllowance: form.breakfastAllowance,
        lunchAllowance: form.lunchAllowance,
        dinnerAllowance: form.dinnerAllowance,
      }));

    setEntries((current) => [...createdEntries, ...current].sort(sortEntriesNewest));
    setSelectedEmployeeId(form.employeeIds[0] ?? 0);
    setForm(createEmptyForm(form.employeeIds[0]));
    setFormError("");
    setTab("summary");
  }

  function exportPayrollPdf() {
    const startLabel = payPeriodData.periodStart.toISOString().slice(0, 10);
    const endLabel = payPeriodData.periodEnd.toISOString().slice(0, 10);
    const fileName = `ccc-payroll-${startLabel}-to-${endLabel}.pdf`;
    const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "letter" });
    const rows = payPeriodData.days.flatMap((day) => day.entries).map((entry) => [
      formatDate(entry.date),
      entry.employeeName,
      getResolvedCompany(entry),
      entry.job,
      entry.start,
      entry.end,
      `${entry.lunchMinutes} min`,
      getMealAllowanceSummary(entry),
      calcHours(entry.start, entry.end, entry.lunchMinutes).toFixed(2),
    ]);

    doc.setFontSize(18);
    doc.text(COMPANY_NAME, 40, 44);
    doc.setFontSize(12);
    doc.text("Payroll Report", 40, 64);
    doc.setFontSize(10);
    doc.text(`Pay Period: ${formatDate(startLabel)} - ${formatDate(endLabel)}`, 40, 84);
    doc.text(`Total Hours: ${payPeriodData.periodTotal.toFixed(2)}`, 40, 100);

    autoTable(doc, {
      startY: 120,
      head: [["Date", "Employee", "Company", "Work", "Start", "End", "Lunch", "Meal Allowance", "Hours"]],
      body: rows,
      styles: { fontSize: 8, cellPadding: 4 },
      headStyles: { fillColor: [35, 35, 35] },
      margin: { left: 40, right: 40 },
    });

    downloadBlob(fileName, doc.output("blob"));
    setLastExportedFileName(fileName);
  }

  function submitToOffice() {
    const startLabel = payPeriodData.periodStart.toISOString().slice(0, 10);
    const endLabel = payPeriodData.periodEnd.toISOString().slice(0, 10);
    const subject = encodeURIComponent(`CCC Payroll Submission ${startLabel} to ${endLabel}`);
    const body = encodeURIComponent([
      `Please find the payroll submission for ${formatDate(startLabel)} to ${formatDate(endLabel)}.`,
      "",
      `Total Hours: ${payPeriodData.periodTotal.toFixed(2)}`,
      `Breakfast Allowances: ${payPeriodData.mealAllowanceTotals.breakfast}`,
      `Lunch Allowances: ${payPeriodData.mealAllowanceTotals.lunch}`,
      `Dinner Allowances: ${payPeriodData.mealAllowanceTotals.dinner}`,
      lastExportedFileName ? `Attach exported PDF: ${lastExportedFileName}` : "Export the PDF first, then attach it to this email.",
    ].join("\n"));

    window.location.href = `mailto:${OFFICE_EMAIL}?subject=${subject}&body=${body}`;
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-orange-50 to-neutral-100 p-4">
      <div className="mx-auto max-w-md space-y-4 pb-28">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}>
          <Card className="overflow-hidden rounded-3xl border-0 bg-white shadow-xl">
            <div className="h-1.5 bg-gradient-to-r from-orange-500 via-red-500 to-black" />
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-orange-600">{COMPANY_NAME}</p>
                <h1 className="text-3xl font-semibold text-neutral-900">CCC Timesheet</h1>
                <p className="text-sm text-neutral-500">Production iPhone-style build</p>
              </div>
              <Badge className="bg-black text-white">Live</Badge>
            </CardContent>
          </Card>
        </motion.div>

        {!isStandalone ? (
          <Card className="rounded-3xl border-0 bg-white shadow-md">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 text-sm font-semibold text-neutral-900">
                    <Smartphone className="h-4 w-4" /> Install on iPhone
                  </div>
                  <p className="mt-1 text-xs text-neutral-500">
                    Open this in Safari, then add it to your Home Screen for a full-screen app experience.
                  </p>
                </div>
                <Button className="bg-black text-white hover:bg-neutral-800" onClick={handleInstall}>
                  <Download className="mr-2 h-4 w-4" /> Install
                </Button>
              </div>
              {showInstallHelp ? (
                <div className="rounded-xl bg-neutral-100 p-3 text-xs text-neutral-700">
                  On iPhone: open in Safari → tap Share → tap <b>Add to Home Screen</b>.
                  <br />
                  On Android/desktop: use the browser install prompt when it appears.
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}

        <Card className="rounded-3xl border-0 bg-white shadow-md">
          <CardContent className="flex items-center justify-between gap-3 p-4">
            <div className="min-w-0">
              <div className="text-sm text-neutral-700">Current Employee</div>
              <div className="mt-1 text-sm text-neutral-500">
                <span className="font-semibold text-neutral-800">{selectedEmployee?.name || "Create your first employee profile to get started"}</span>
              </div>
            </div>
            <Button className="bg-black text-white" onClick={() => setTab("profile")}>Manage</Button>
          </CardContent>
        </Card>

        <Card className="rounded-3xl border-0 bg-white shadow-md">
          <CardContent className="space-y-4 p-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-xs text-neutral-500">Current Pay Period Hours</p>
                <p className="text-3xl font-semibold">{payPeriodData.periodTotal.toFixed(2)}</p>
              </div>
              <div className="rounded-2xl bg-orange-100 p-3 text-orange-600">
                <Clock3 className="h-5 w-5" />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <MetricTile label="Hours" value={`${payPeriodData.periodTotal.toFixed(2)}h`} />
              <MetricTile label="Entries" value={`${payPeriodData.days.flatMap((day) => day.entries).length}`} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <MetricTile label="Breakfast" value={`${payPeriodData.mealAllowanceTotals.breakfast}`} />
              <MetricTile label="Lunch" value={`${payPeriodData.mealAllowanceTotals.lunch}`} />
              <MetricTile label="Dinner" value={`${payPeriodData.mealAllowanceTotals.dinner}`} />
            </div>
            <div className="h-40 rounded-2xl bg-white">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData}>
                  <XAxis dataKey="date" />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="hours" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        <Tabs value={tab} onValueChange={(value) => setTab(value as AppTab)}>
          <TabsList className="sticky top-2 z-30 grid h-auto grid-cols-5 gap-1 rounded-2xl bg-white p-1 shadow-md">
            <TabsTrigger value="company" activeValue={tab} onSelect={(value) => setTab(value as AppTab)} className="rounded-xl">Company</TabsTrigger>
            <TabsTrigger value="profile" activeValue={tab} onSelect={(value) => setTab(value as AppTab)} className="rounded-xl">Profile</TabsTrigger>
            <TabsTrigger value="summary" activeValue={tab} onSelect={(value) => setTab(value as AppTab)} className="rounded-xl">Summary</TabsTrigger>
            <TabsTrigger value="period" activeValue={tab} onSelect={(value) => setTab(value as AppTab)} className="rounded-xl">Period</TabsTrigger>
            <TabsTrigger value="report" activeValue={tab} onSelect={(value) => setTab(value as AppTab)} className="rounded-xl">Report</TabsTrigger>
          </TabsList>

          <TabsContent value="profile" activeValue={tab} className="space-y-3 pt-3">
            <SectionCard title="Employee Picker" icon={<Users className="h-4 w-4" />}>
              <div className="space-y-3">
                <Label>Select Employee</Label>
                <select value={selectedEmployeeId} onChange={(e) => setSelectedEmployeeId(Number(e.target.value))} className="mt-1 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm">
                  <option value={0}>No employee selected</option>
                  {employees.map((employee) => (
                    <option key={employee.id} value={employee.id}>
                      {employee.name}
                      {employee.status === "Inactive" ? " (Inactive)" : ""}
                    </option>
                  ))}
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => setTab("summary")}>View Summary</Button>
                  <Button className="bg-black text-white" onClick={() => openNewEntry("select")} disabled={!hasEmployees}>New Entry</Button>
                </div>
              </div>
            </SectionCard>

            <SectionCard title="Add Employee" icon={<Plus className="h-4 w-4" />}>
              <div className="space-y-3">
                <div><Label>Name</Label><Input placeholder="Employee full name" value={newEmployee.name} onChange={(e) => setNewEmployee({ ...newEmployee, name: e.target.value })} /></div>
                <div><Label>Role</Label><Input placeholder="Technician, Electrician, Labourer..." value={newEmployee.role} onChange={(e) => setNewEmployee({ ...newEmployee, role: e.target.value })} /></div>
                <div><Label>Phone</Label><Input placeholder="705-000-0000" value={newEmployee.phone} onChange={(e) => setNewEmployee({ ...newEmployee, phone: e.target.value })} /></div>
                <div><Label>Email</Label><Input placeholder="name@centralcable.on.ca" value={newEmployee.email} onChange={(e) => setNewEmployee({ ...newEmployee, email: e.target.value })} /></div>
                <div><Label>Trade / Classification</Label><Input placeholder="Apprentice, Journeyman, Fibre Tech..." value={newEmployee.trade} onChange={(e) => setNewEmployee({ ...newEmployee, trade: e.target.value })} /></div>
                <Button className="w-full bg-black text-white" onClick={() => {
                  const created = addEmployeeFromForm(newEmployee);
                  if (created) {
                    setNewEmployee(EMPTY_EMPLOYEE);
                    setTab("summary");
                  }
                }}>
                  <Plus className="mr-2 h-4 w-4" /> Add Employee
                </Button>
              </div>
            </SectionCard>

            {selectedEmployee ? (
              <SectionCard title="Employee Profile" icon={<UserCircle2 className="h-4 w-4" />}>
                <div className="space-y-3">
                  <div><Label>Name</Label><Input value={selectedEmployee.name} onChange={(e) => updateEmployeeField("name", e.target.value)} /></div>
                  <div><Label>Role</Label><Input value={selectedEmployee.role} onChange={(e) => updateEmployeeField("role", e.target.value)} /></div>
                  <div><Label>Phone</Label><Input value={selectedEmployee.phone} onChange={(e) => updateEmployeeField("phone", e.target.value)} /></div>
                  <div><Label>Email</Label><Input value={selectedEmployee.email} onChange={(e) => updateEmployeeField("email", e.target.value)} /></div>
                  <div><Label>Trade</Label><Input value={selectedEmployee.trade} onChange={(e) => updateEmployeeField("trade", e.target.value)} /></div>
                  <div>
                    <Label>Status</Label>
                    <select value={selectedEmployee.status} onChange={(e) => updateEmployeeField("status", e.target.value)} className="mt-1 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm">
                      <option value="Active">Active</option>
                      <option value="Inactive">Inactive</option>
                    </select>
                  </div>
                  <div>
                    <Label>Profile Photo</Label>
                    <Input type="file" accept="image/*" onChange={(e) => void handleProfilePhotoUpload(selectedEmployee.id, e.target.files?.[0])} />
                  </div>
                </div>
              </SectionCard>
            ) : null}
          </TabsContent>

          <TabsContent value="summary" activeValue={tab} className="space-y-3 pt-3">
            {summaryEntries.length === 0 ? (
              <SectionCard>
                <div className="space-y-3 p-2 text-center">
                  <div className="text-base font-semibold text-neutral-800">No entries yet</div>
                  <div className="text-sm text-neutral-500">Add your first employee, then create a timesheet entry.</div>
                  <div className="flex justify-center gap-2">
                    <Button variant="outline" onClick={() => setTab("profile")}>Add Employee</Button>
                    <Button className="bg-black text-white" onClick={() => openNewEntry("select")} disabled={!hasEmployees}>New Entry</Button>
                  </div>
                </div>
              </SectionCard>
            ) : (
              summaryEntries.map((entry) => (
                <SectionCard key={entry.id}>
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="truncate font-semibold">{entry.job || "No job entered"}</div>
                        <div className="text-xs text-neutral-500">{entry.employeeName}</div>
                        <div className="text-xs text-neutral-500">{getResolvedCompany(entry)}</div>
                      </div>
                      <div className="flex gap-1">
                        <Button variant="outline" size="sm" onClick={() => editEntry(entry)}><Pencil className="h-4 w-4" /></Button>
                        <Button variant="outline" size="sm" onClick={() => deleteEntry(entry.id)}><Trash2 className="h-4 w-4" /></Button>
                      </div>
                    </div>
                    <div className="text-sm">{formatDate(entry.date)}</div>
                    <div className="text-sm">{entry.start} - {entry.end} ({calcHours(entry.start, entry.end, entry.lunchMinutes)} hrs)</div>
                    <div className="text-xs text-neutral-500">Meal Allowance: {getMealAllowanceSummary(entry)}</div>
                    {entry.note ? <div className="text-xs text-neutral-500">Note: {entry.note}</div> : null}
                  </div>
                </SectionCard>
              ))
            )}
          </TabsContent>

          <TabsContent value="period" activeValue={tab} className="space-y-3 pt-3">
            <SectionCard title="2-Week Pay Period" icon={<CalendarDays className="h-4 w-4" />}>
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPayPeriodOffset((current) => current - 1)}>
                    <ChevronLeft className="mr-1 h-4 w-4" /> Previous
                  </Button>
                  <div className="text-center">
                    <div className="font-semibold">{formatDate(payPeriodData.periodStart.toISOString().slice(0, 10))}</div>
                    <div className="text-xs text-neutral-500">to {formatDate(payPeriodData.periodEnd.toISOString().slice(0, 10))}</div>
                  </div>
                  <Button variant="outline" size="sm" onClick={() => setPayPeriodOffset((current) => current + 1)}>
                    Next <ChevronRight className="ml-1 h-4 w-4" />
                  </Button>
                </div>
                <div className="space-y-2">
                  {payPeriodData.days.map((day) => (
                    <div key={day.dateKey} className="rounded-xl border p-3">
                      <div className="mb-2 flex items-center justify-between">
                        <div>
                          <div className="font-semibold">{day.label}</div>
                          <div className="text-xs text-neutral-500">{day.sublabel}</div>
                        </div>
                        <Badge>{day.total.toFixed(2)} hrs</Badge>
                      </div>
                      {day.entries.length ? day.entries.map((entry) => (
                        <div key={entry.id} className="mt-2 rounded-lg bg-neutral-100 p-2 text-sm">
                          <div className="font-medium">{entry.employeeName}</div>
                          <div className="text-neutral-600">{getResolvedCompany(entry)} • {entry.job}</div>
                          <div className="text-xs text-neutral-500">Meal Allowance: {getMealAllowanceSummary(entry)}</div>
                        </div>
                      )) : <div className="text-sm text-neutral-500">No entries</div>}
                    </div>
                  ))}
                </div>
              </div>
            </SectionCard>

            <SectionCard title="Employee Totals" icon={<Users className="h-4 w-4" />}>
              <div className="space-y-2">
                {payPeriodData.employeeTotals.length ? payPeriodData.employeeTotals.map((employee) => (
                  <div key={employee.id} className="flex items-center justify-between rounded-xl bg-neutral-100 p-3 text-sm">
                    <span>{employee.name}</span>
                    <span className="font-semibold">{employee.hours.toFixed(2)} hrs</span>
                  </div>
                )) : <div className="text-sm text-neutral-500">No employee hours this period</div>}
              </div>
            </SectionCard>

            <SectionCard title="Company Totals" icon={<Building2 className="h-4 w-4" />}>
              <div className="space-y-2">
                {payPeriodData.companyTotals.length ? payPeriodData.companyTotals.map(([company, hours]) => (
                  <div key={company} className="flex items-center justify-between rounded-xl bg-neutral-100 p-3 text-sm">
                    <span>{company}</span>
                    <span className="font-semibold">{Number(hours).toFixed(2)} hrs</span>
                  </div>
                )) : <div className="text-sm text-neutral-500">No company hours this period</div>}
              </div>
            </SectionCard>
          </TabsContent>

          <TabsContent value="report" activeValue={tab} className="pt-3">
            <SectionCard title="Pay Period Report" icon={<FileText className="h-4 w-4" />}>
              <div className="space-y-3 text-sm">
                <p>Pay Period: {formatDate(payPeriodData.periodStart.toISOString().slice(0, 10))} - {formatDate(payPeriodData.periodEnd.toISOString().slice(0, 10))}</p>
                <p>Total Hours: {payPeriodData.periodTotal.toFixed(2)}</p>
                <p>Breakfast Allowances: {payPeriodData.mealAllowanceTotals.breakfast}</p>
                <p>Lunch Allowances: {payPeriodData.mealAllowanceTotals.lunch}</p>
                <p>Dinner Allowances: {payPeriodData.mealAllowanceTotals.dinner}</p>
                <div className="grid gap-2">
                  <Button className="w-full bg-black text-white hover:bg-neutral-800" onClick={exportPayrollPdf}>
                    <FileText className="mr-2 h-4 w-4" /> Export Payroll PDF
                  </Button>
                  <Button className="w-full bg-orange-500 text-white hover:bg-orange-600" onClick={submitToOffice}>
                    <Mail className="mr-2 h-4 w-4" /> Submit to Office
                  </Button>
                </div>
                <div className="rounded-xl bg-neutral-100 p-3 text-neutral-600">
                  {lastExportedFileName ? `Latest export: ${lastExportedFileName}` : "Export the payroll PDF before sending."}
                </div>
              </div>
            </SectionCard>
          </TabsContent>
        </Tabs>

        {tab === "company" ? (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-neutral-100 p-4">
            <div className="mx-auto max-w-md space-y-4">
              <div className="flex items-center justify-between pt-2">
                <div>
                  <h2 className="text-2xl font-semibold">Company Info</h2>
                  <p className="text-sm text-neutral-500">{COMPANY_NAME}</p>
                </div>
                <Button variant="outline" onClick={() => setTab("summary")}>Back</Button>
              </div>
              <SectionCard>
                <div className="space-y-2 text-sm">
                  <div>Office: <a href="tel:17056945255" className="font-semibold underline">705-694-5255</a></div>
                  <div>Address: 87 Joudrey Drive, Wahnapitae, Ontario, Canada</div>
                  <div>Email: <a href={`mailto:${OFFICE_EMAIL}`} className="underline">{OFFICE_EMAIL}</a></div>
                </div>
              </SectionCard>
            </div>
          </div>
        ) : null}

        {tab === "new" ? (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-neutral-100 p-4">
            <div className="mx-auto max-w-md space-y-4">
              <div className="flex items-center justify-between pt-2">
                <div>
                  <h2 className="text-2xl font-semibold">{editingEntryId ? "Edit Entry" : "New Entry"}</h2>
                  <p className="text-sm text-neutral-500">Select a profile or add a new one</p>
                </div>
                <Button variant="outline" onClick={() => { setEditingEntryId(null); setTab("summary"); }} disabled={!hasEmployees}>Close</Button>
              </div>

              <SectionCard>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant={entrySetupMode === "select" ? "default" : "secondary"}
                    className={entrySetupMode === "select" ? "bg-orange-500 text-white hover:bg-orange-600" : "bg-neutral-100 text-neutral-700"}
                    onClick={() => setEntrySetupMode("select")}
                    disabled={!hasEmployees}
                  >
                    Use Existing Profile
                  </Button>
                  <Button
                    variant={entrySetupMode === "add" ? "default" : "secondary"}
                    className={entrySetupMode === "add" ? "bg-black text-white hover:bg-neutral-800" : "bg-neutral-100 text-neutral-700"}
                    onClick={() => setEntrySetupMode("add")}
                  >
                    Add New Profile
                  </Button>
                </div>
              </SectionCard>

              {entrySetupMode === "add" ? (
                <SectionCard title="Create Profile First" icon={<UserCircle2 className="h-4 w-4" />}>
                  <div className="space-y-3">
                    <div><Label>Name</Label><Input value={newEmployee.name} onChange={(e) => setNewEmployee({ ...newEmployee, name: e.target.value })} /></div>
                    <div><Label>Role</Label><Input value={newEmployee.role} onChange={(e) => setNewEmployee({ ...newEmployee, role: e.target.value })} /></div>
                    <div><Label>Phone</Label><Input value={newEmployee.phone} onChange={(e) => setNewEmployee({ ...newEmployee, phone: e.target.value })} /></div>
                    <div><Label>Email</Label><Input value={newEmployee.email} onChange={(e) => setNewEmployee({ ...newEmployee, email: e.target.value })} /></div>
                    <div><Label>Trade</Label><Input value={newEmployee.trade} onChange={(e) => setNewEmployee({ ...newEmployee, trade: e.target.value })} /></div>
                    <div><Label>Profile Photo</Label><Input type="file" accept="image/*" onChange={(e) => void handleNewEmployeePhotoUpload(e.target.files?.[0])} /></div>
                    <Button className="w-full bg-black text-white hover:bg-neutral-800" onClick={startEntryFromNewProfile}>
                      <Plus className="mr-2 h-4 w-4" /> Save Profile and Continue
                    </Button>
                  </div>
                </SectionCard>
              ) : null}

              {entrySetupMode === "select" ? (
                <SectionCard title="Entry Details" icon={<CalendarDays className="h-4 w-4" />}>
                  <div className="space-y-3">
                    <div>
                      <Label>Date</Label>
                      <Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <Label>Employees</Label>
                        {!editingEntryId ? (
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setForm((current) => ({
                                ...current,
                                employeeIds: employees.filter((employee) => employee.status === "Active").map((employee) => employee.id),
                              }))}
                            >
                              Select All
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => setForm((current) => ({ ...current, employeeIds: [] }))}>
                              Clear
                            </Button>
                          </div>
                        ) : null}
                      </div>
                      <div className="mt-1 text-xs text-neutral-500">Selected: {form.employeeIds.length} employee(s)</div>
                      <ScrollArea className="mt-2 max-h-52 rounded-xl border bg-white p-3">
                        <div className="space-y-2">
                          {employees.map((employee) => {
                            const isSelected = form.employeeIds.includes(employee.id);
                            const isCurrent = employee.id === selectedEmployeeId;
                            const isInactive = employee.status === "Inactive";
                            const isLocked = Boolean(editingEntryId) && !isSelected;
                            return (
                              <button
                                key={employee.id}
                                type="button"
                                disabled={isInactive || isLocked}
                                className={`w-full rounded-xl border px-3 py-2 text-left ${isSelected ? "border-orange-400 bg-orange-50" : isCurrent ? "border-black bg-neutral-100" : "border-transparent bg-white hover:bg-neutral-50"} ${isInactive || isLocked ? "cursor-not-allowed opacity-50" : ""}`}
                                onClick={() => !isInactive && !isLocked && toggleEmployeeSelection(employee.id)}
                              >
                                <div className="flex items-center justify-between gap-3 text-sm">
                                  <div>
                                    <div className="font-medium">{employee.name}</div>
                                    <div className="text-xs text-neutral-500">{employee.role || "Employee"}</div>
                                  </div>
                                  <div className="flex gap-1">
                                    {isCurrent ? <Badge>Current</Badge> : null}
                                    {isSelected ? <Badge className="bg-orange-500 text-white">Selected</Badge> : null}
                                  </div>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </ScrollArea>
                    </div>

                    <div>
                      <Label>Company</Label>
                      <select
                        value={form.company}
                        onChange={(e) => setForm({
                          ...form,
                          company: e.target.value,
                          customCompany: e.target.value === "Other" ? form.customCompany : "",
                        })}
                        className="mt-1 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm"
                      >
                        <option value="">Select company</option>
                        {COMPANIES.map((company) => (
                          <option key={company} value={company}>{company}</option>
                        ))}
                      </select>
                    </div>

                    {form.company === "Other" ? (
                      <div>
                        <Label>Other Company Name</Label>
                        <Input value={form.customCompany} onChange={(e) => setForm({ ...form, customCompany: e.target.value })} />
                      </div>
                    ) : null}

                    <div>
                      <Label>Job / Work Performed</Label>
                      <Input value={form.job} onChange={(e) => setForm({ ...form, job: e.target.value })} />
                    </div>

                    <div>
                      <Label>Note</Label>
                      <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <Label>Start Time</Label>
                        <Input type="time" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} />
                      </div>
                      <div>
                        <Label>End Time</Label>
                        <Input type="time" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} />
                      </div>
                    </div>

                    <div>
                      <Label>Lunch Time</Label>
                      <select value={form.lunchMinutes} onChange={(e) => setForm({ ...form, lunchMinutes: e.target.value })} className="mt-1 h-11 w-full rounded-xl border border-neutral-300 bg-white px-3 text-sm">
                        <option value="0">No lunch</option>
                        <option value="15">15 minutes</option>
                        <option value="30">30 minutes</option>
                        <option value="45">45 minutes</option>
                        <option value="60">60 minutes</option>
                      </select>
                    </div>

                    <div className="space-y-2">
                      <Label>Meal Allowance</Label>
                      <div className="grid grid-cols-1 gap-2 rounded-xl border bg-white p-3">
                        <label className="flex items-center gap-3 text-sm">
                          <input type="checkbox" checked={form.breakfastAllowance} onChange={(e) => setForm({ ...form, breakfastAllowance: e.target.checked })} />
                          <span>Breakfast</span>
                        </label>
                        <label className="flex items-center gap-3 text-sm">
                          <input type="checkbox" checked={form.lunchAllowance} onChange={(e) => setForm({ ...form, lunchAllowance: e.target.checked })} />
                          <span>Lunch</span>
                        </label>
                        <label className="flex items-center gap-3 text-sm">
                          <input type="checkbox" checked={form.dinnerAllowance} onChange={(e) => setForm({ ...form, dinnerAllowance: e.target.checked })} />
                          <span>Dinner</span>
                        </label>
                      </div>
                    </div>

                    <div className="rounded-xl bg-neutral-100 p-3 text-sm text-neutral-600">
                      Total for this entry: {calcHours(form.start, form.end, form.lunchMinutes).toFixed(2)} hrs per employee
                    </div>

                    {formError ? (
                      <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                        <CircleAlert className="mt-0.5 h-4 w-4" />
                        <span>{formError}</span>
                      </div>
                    ) : null}

                    <Button className="w-full bg-green-500 text-white hover:bg-green-600" onClick={saveEntry}>
                      <Plus className="mr-2 h-4 w-4" /> {editingEntryId ? "Save Changes" : "Complete Entries"}
                    </Button>
                  </div>
                </SectionCard>
              ) : null}
            </div>
          </div>
        ) : null}

        {hasEmployees ? (
          <Button onClick={() => openNewEntry("select")} className="fixed bottom-4 left-1/2 z-40 h-14 -translate-x-1/2 rounded-full border-4 border-white bg-green-500 px-6 text-white shadow-xl hover:bg-green-600">
            <Plus className="mr-2 h-5 w-5" /> Add New Entry
          </Button>
        ) : (
          <Button onClick={() => setTab("profile")} className="fixed bottom-4 left-1/2 z-40 h-14 -translate-x-1/2 rounded-full border-4 border-white bg-black px-6 text-white shadow-xl hover:bg-neutral-800">
            <Plus className="mr-2 h-5 w-5" /> Add First Employee
          </Button>
        )}
      </div>
    </div>
  );
}
