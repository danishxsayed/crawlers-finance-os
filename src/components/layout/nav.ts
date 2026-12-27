import type { Action } from "@/lib/permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: string; // lucide icon name, resolved in Sidebar
  permission: Action;
}

/** PRD §3 sidebar order. Items the user cannot use are hidden (server still enforces). */
export const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "LayoutDashboard", permission: "dashboard.view" },
  { href: "/projects", label: "Projects", icon: "FolderKanban", permission: "project.view" },
  { href: "/clients", label: "Clients", icon: "Users", permission: "client.view" },
  { href: "/agents", label: "Agents", icon: "Handshake", permission: "project.manage" },
  { href: "/invoices", label: "Invoices", icon: "FileText", permission: "invoice.view" },
  { href: "/payments", label: "Payments", icon: "IndianRupee", permission: "payment.view" },
  { href: "/expenses", label: "Expenses", icon: "Receipt", permission: "expense.view" },
  { href: "/transactions", label: "Transactions", icon: "ArrowLeftRight", permission: "transaction.view" },
  { href: "/reports", label: "Reports", icon: "BarChart3", permission: "report.view" },
  { href: "/approvals", label: "Approvals", icon: "CheckCircle2", permission: "approval.view" },
  { href: "/team", label: "Team", icon: "UserCog", permission: "team.manage" },
  { href: "/settings", label: "Settings", icon: "Settings", permission: "settings.view" },
];
