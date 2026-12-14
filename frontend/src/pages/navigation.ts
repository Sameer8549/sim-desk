const destinations: Record<string, string> = {
  Home: "/home/index.html",
  Inventory: "/inventory/index.html",
  Handovers: "/handovers/issue/index.html",
  Bills: "/bills/index.html",
  Reports: "/reports/analytics/index.html",
  "Register new": "/inventory/register/index.html",
  "Add SIM": "/inventory/register/index.html",
  Issue: "/handovers/issue/index.html",
  Return: "/handovers/return/index.html",
  Transfer: "/handovers/transfer/index.html",
  "Transfer and status": "/handovers/transfer/index.html",
  Analytics: "/reports/analytics/index.html",
  Downloads: "/reports/downloads/index.html",
  Activity: "/reports/activity/index.html",
  "Back to Home": "/home/index.html",
  "Back to Inventory": "/inventory/index.html",
  "View in Inventory": "/inventory/index.html",
  "← Back to Home": "/home/index.html",
  "← Back to Inventory": "/inventory/index.html",
};

function appUrl(path: string) {
  const base = import.meta.env.BASE_URL.replace(/\/$/, "");
  return `${base}${path}`;
}

export function dashboardPath(label: string) {
  return appUrl(destinations[label] || "/home/index.html");
}

function go(path: string) {
  window.location.assign(appUrl(path));
}

export function installDashboardNavigation() {
  const wireVisibleLinks = () => {
    document.querySelectorAll<HTMLButtonElement>(".sidebar nav button.nav-item").forEach((button) => {
      const label = button.textContent?.replace(/\s+/g, " ").trim() || "";
      if (!destinations[label]) return;
      const link = document.createElement("a");
      link.className = button.className;
      link.href = dashboardPath(label);
      link.innerHTML = button.innerHTML;
      link.setAttribute("aria-label", label);
      button.replaceWith(link);
    });

    document.querySelectorAll<HTMLButtonElement>(".tabs button, .main-tabs button, .report-tabs button, .flow-links button").forEach((button) => {
      const label = button.textContent?.replace(/\s+/g, " ").trim() || "";
      if (!destinations[label]) return;
      const link = document.createElement("a");
      link.className = button.className;
      link.href = dashboardPath(label);
      link.innerHTML = button.innerHTML;
      link.setAttribute("role", button.getAttribute("role") || "link");
      button.replaceWith(link);
    });

    document.querySelectorAll<HTMLButtonElement>("button").forEach((button) => {
      const label = button.textContent?.replace(/\s+/g, " ").trim() || "";
      if (!destinations[label]) return;
      const link = document.createElement("a");
      link.className = button.className;
      link.href = dashboardPath(label);
      link.innerHTML = button.innerHTML;
      link.setAttribute("aria-label", button.getAttribute("aria-label") || label);
      link.style.color = "inherit";
      link.style.textDecoration = "none";
      button.replaceWith(link);
    });
  };

  const sharedStyles = document.createElement("style");
  sharedStyles.textContent = `
    .sidebar nav a.nav-item { color: inherit; cursor: pointer; text-decoration: none; }
    a.primary-button, a.secondary-button, a.action-button, a.filter-button,
    a.download-button, a.danger-button, a.nav-item {
      align-items: center; box-sizing: border-box; justify-content: center;
      text-decoration: none;
    }
    :is(.tabs,.main-tabs,.report-tabs,.flow-links) > a {
      align-items: center; background: #fff; color: #000; display: inline-flex;
      font-weight: 700; height: 100%; justify-content: center; text-decoration: none;
    }
    :is(.tabs,.main-tabs,.report-tabs,.flow-links) > a.active,
    :is(.tabs,.main-tabs,.report-tabs,.flow-links) > a[aria-selected="true"] {
      border-bottom: 6px solid #ffe500;
    }
    .table-wrap, .holdings-table, .recent-table, .result-list, .data-table,
    .activity-table { max-width: 100%; overscroll-behavior-inline: contain; }
    @media (max-width: 700px) {
      .page-head { align-items: flex-start; flex-wrap: wrap; gap: 16px; }
      .page-head > .primary-button {
        display: inline-flex !important; font-size: 18px !important;
        padding: 0 16px !important; width: 100% !important;
      }
      .download-button {
        display: inline-flex !important; font-size: 16px !important;
        gap: 8px !important; padding: 0 14px !important; width: auto !important;
      }
      .download-button svg { display: block !important; }
      .status-tabs {
        display: flex !important; flex-basis: 100% !important; flex-wrap: wrap !important;
        gap: 4px !important; margin: 0 !important; overflow: visible !important;
        padding: 0 !important;
      }
      .status-tabs button { flex: 0 1 auto; padding-inline: 9px !important; }
      :is(.tabs,.main-tabs,.report-tabs,.flow-links) {
        max-width: 100%; overflow-x: auto; overscroll-behavior-inline: contain;
      }
      :is(.tabs,.main-tabs,.report-tabs,.flow-links) > a {
        flex: 0 0 auto; min-height: 54px; padding-inline: 2px;
      }
      .drawer-actions, .dialog-actions, .success-actions {
        max-width: 100%;
      }
      .drawer-actions > a, .dialog-actions > a, .success-actions > a {
        max-width: 100%; white-space: normal;
      }
    }
  `;
  document.head.appendChild(sharedStyles);

  const observer = new MutationObserver(wireVisibleLinks);
  observer.observe(document.body, { childList: true, subtree: true });
  queueMicrotask(wireVisibleLinks);

  document.addEventListener("click", (event) => {
    const target = event.target as HTMLElement;
    const button = target.closest("button");
    const brand = target.closest(".brand");

    if (brand) {
      event.preventDefault();
      go("/home/");
      return;
    }

    if (!button) return;

    const metric = button.closest(".metric");
    if (metric) {
      const label = metric.textContent?.replace(/\s+/g, " ").trim() || "All";
      event.preventDefault();
      go(`/inventory/?filter=${encodeURIComponent(label)}`);
      return;
    }

    const label = button.textContent?.replace(/\s+/g, " ").trim() || "";
    const destination = destinations[label];
    if (!destination) return;

    event.preventDefault();
    event.stopPropagation();
    go(destination);
  }, true);
}
