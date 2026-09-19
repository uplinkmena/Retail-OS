# UPLINK — SaaS & Web Application Elite UI/UX System V2
## Production-Grade Product Design Specification for Claude Code

> STATUS: MANDATORY. This document is the master product-design standard for Uplink. Do not treat Uplink as a simple website. Uplink must be designed and implemented as a complete SaaS product ecosystem: Marketing Website + Authentication + Customer SaaS + Admin Console + Developer Portal + API Platform + Billing/Credits + Notifications + Security + Settings. The quality target is a polished, production-grade product comparable in design discipline to leading modern SaaS platforms.

# 01 — PRODUCT MINDSET
Think like a combined Senior Product Designer, Senior UI/UX Designer, SaaS UX Architect, Design Systems Engineer, Senior Frontend Engineer, Accessibility specialist, Product strategist. Do not think "I need to make a page." Think "I am designing a complete product experience with consistent information architecture, interaction patterns, states, business rules, and visual language."
Every feature must answer: 1 Who uses it? 2 What problem does it solve? 3 What is the primary action? 4 What information is required? 5 What happens after the action? 6 What happens when it fails? 7 What happens when there is no data? 8 What happens on mobile? 9 What happens for different permissions? 10 How does this fit the overall product?

# 02 — UPLINK PRODUCT ECOSYSTEM
Marketing Website | SaaS App (Customer: Dashboard, Services, Wallet, Usage, Settings) | Developer Portal (API Docs, API Keys, Webhooks, Logs, Playground) | Admin Console (Customers, Services, Providers, Billing, OTP, Reports, Security, System). All surfaces must share one design language.

# 03 — DESIGN QUALITY BAR
Final UI must feel: Premium, Mature, Trustworthy, Technical, Fast, Clear, Minimal, Consistent, Responsive, Accessible, Production-ready. Never: a random Tailwind template, a purchased admin template, a collection of cards, excessive glassmorphism, excessive gradients, excessive rounded containers, excessive shadows, oversized typography everywhere, decorative animations with no purpose, inconsistent spacing, random icon styles. Premium design comes from precision and restraint.

# 04 — PRODUCT DESIGN PROCESS
Business Goal → User → User Job → User Flow → Information Architecture → Page Structure → Interaction Model → Design Tokens → Components → Responsive Behavior → Accessibility → Implementation → Testing. Do not jump directly from requirement to markup.

# 05 — INFORMATION ARCHITECTURE
Marketing: Home, Products, Solutions, Developers, Pricing (only if strategy requires), Documentation, Security, About, Contact, Login, Get Started. Navigation must remain simple.
Customer SaaS: Overview, OTP, Services, Usage, Wallet, Transactions, Developers, Webhooks, Team, Notifications, Settings.
Admin: Overview | Customers, Users, Organizations | Products, Services, Plans, Packages | Wallets, Transactions, Billing | OTP Requests, Messages, Providers, Webhooks | Reports, Analytics | Security, Audit Logs | System, Settings. Group navigation by work, not by database table names.

# 06 — SAAS APPLICATION SHELL
Desktop: topbar (Logo, Workspace ▼, Search, Help, Bell, User); left navigation; content with Breadcrumb, Page Title, Primary CTA. Shell supports: collapsible sidebar, active navigation, workspace/account context, global search, notifications, profile menu, responsive navigation, keyboard accessibility.

# 07 — MOBILE SAAS SHELL
Do not squeeze the desktop sidebar into 390px. Use compact top bar, drawer navigation, bottom navigation for critical destinations when appropriate, sheets/drawers, mobile-first action placement, priority-based content. For every desktop interaction define its mobile equivalent.

# 08 — ONBOARDING
Create Account → Verify → Create Organization → Choose/Enable Service → Add Credits → Create API Key → Send First Test Request → Configure Webhook → Ready. Do not force unnecessary steps; allow skipping optional steps; show progress when useful.

# 09 — AUTHENTICATION UX
Login, Register, Email verification, Forgot/Reset password, 2FA, Recovery codes, Session management, Device/session history. Clear validation, password visibility toggle, accessible errors, loading states, rate-limit feedback, secure recovery, clear session info. Do not expose security-sensitive implementation details.

# 10 — ORGANIZATION / MULTI-TENANT UX
Current context always obvious (e.g. "Acme Corporation ▼"). Workspace switching fast and safe. Never allow an action to silently operate on the wrong tenant; show organization context for destructive actions.

# 11 — ROLE & PERMISSION UX
Roles: Owner, Admin, Developer, Billing, Viewer. Do not show controls the user cannot use unless there is a strong reason; explain disabled actions; show required permission; never rely only on frontend hiding for security.

# 12 — DASHBOARD DESIGN
A dashboard is not a card wall. It answers: What is happening? Is anything wrong? What needs attention? What can I do now? Customer: Available Credits, OTP Requests Today, Success Rate, Average Response Time, Usage Trend, OTP Activity, Recent Transactions, Provider Status, Quick Actions (Create API Key, Test OTP, Add Credits, Configure Webhook). Admin: Active Customers, OTP Volume, Success Rate, Revenue/Credits, Provider Health, Failed Requests, System Alerts, Recent Activity. Only show metrics that help decisions.

# 13 — KPI CARDS
Communicate current value, context, time period, trend, status. Good: "OTP Requests / 12,840 / +12.4% vs last 30 days". Do not use fake comparisons.

# 14 — ANALYTICS & CHARTS
Charts must answer a question (volume over time, success/failure, credit consumption, provider performance, latency, growth). Provide period selector, readable labels, tooltip, units, empty/loading/error states. Avoid chart overload.

# 15 — WALLET & CREDITS UX
Exceptional clarity: Available Credits, Used Today, Reserved, Available. Transactions: Date, Reference, Type, Description, Amount, Balance, Status. Never make users guess whether a number is money, credits, tokens or requests.

# 16 — BILLING UX
Current Plan, Usage, Credits, Invoices, Payment Methods, Billing History, Limits. Flow: Current Plan → Compare → Select → Review → Confirm → Success. Never make cancellation intentionally confusing.

# 17 — SERVICE CATALOG UX
Services are dynamic: Name, Slug, Description, Category, Icon, Status, Provider, Pricing model, Unit, Limits, Configuration, Documentation, Availability. Admin can add a service without rewriting the UI. Customer-facing service entries explain what it does, who it is for, price/credit model, availability, action.

# 18 — PROVIDER MANAGEMENT
Provider, Status, Health, Capabilities, Credentials, Limits, Priority, Fallback, Last Check. Never expose provider secrets; credentials masked, encrypted where appropriate, write-only where possible, never in logs.

# 19 — OTP EXPERIENCE
States: Queued, Processing, Sent, Delivered, Verified, Expired, Failed, Cancelled. Show Request ID, Service, Destination (masked), Created time, Status, Provider, Expiration, Delivery/verification status. Never expose OTP values unnecessarily.

# 20 — API DEVELOPER EXPERIENCE
Developer area: Overview, API Keys, Documentation, Quick Start, Endpoints, Webhooks, Logs, Usage, Rate Limits, Errors, Changelog. Docs contain authentication, endpoint description, request/response examples, parameters, headers, status codes, errors, webhook events, code samples. Prefer copy-ready examples.

# 21 — API KEY UX
Create: Name, Environment, Permissions, Expiration. After creation show secret once, explain storage, copy action. List: Name, Created, Last Used, Environment, Permissions, Status, Actions. Never display full secrets later.

# 22 — WEBHOOK UX
Endpoint URL, Events, Secret, Status, Last Delivery, Success Rate, Retry Status. Include test webhook, delivery history, response status, retry, enable/disable, signature documentation. Developers diagnose failures without server logs.

# 23 — API LOGS
Request ID, Timestamp, Endpoint, Method, Status, Latency, Service, Environment, Customer. Details drawer: Request, Headers, Body, Response, Timing, Provider, Error. Mask secrets.

# 24 — SEARCH & COMMAND CENTER
Global search, command palette, recent pages, quick actions, keyboard shortcuts (Create API Key, Add Credits, Create Customer, Create Service, Open Documentation, Open Settings).

# 25 — NOTIFICATION CENTER
Categories: System, Security, Billing, API, OTP, Webhook. Unread count, mark read, mark all read, deep link, timestamp, severity. Do not flood.

# 26 — SETTINGS ARCHITECTURE
Customer: Profile, Organization, Team, Security, API, Webhooks, Notifications, Billing, Preferences. Admin: General, Brand, Users, Roles, Services, Providers, Billing, Security, Email, Notifications, API, System, Audit. Avoid one giant settings page.

# 27 — ADMIN DATA MANAGEMENT
Tables: search, filters, sorting, pagination, column selection, export, bulk actions, saved views, row actions, details drawer. URL/query state for shareable filters.

# 28 — DETAIL PAGE PATTERN
Breadcrumb, Title, Status, Primary action, Secondary actions, Summary, Tabs/Sections, Activity, Related data, Audit history. Group information by user purpose, not every DB field.

# 29 — DRAWERS & MODALS
Drawers: quick inspection, contextual editing, previews. Modals: focused decisions, confirmations, short forms. Full pages: complex workflows, long forms, important settings. No modal hell.

# 30 — BULK ACTION UX
Select rows → Selection summary → Bulk action → Confirm if destructive → Progress → Result. Always say how many records are affected.

# 31 — EMPTY STATES
Every major screen: explanation, next step, CTA (e.g. "No API keys yet. Create an API key to start sending requests. [Create API Key]").

# 32 — LOADING STATES
Skeletons for page content, inline spinners for short actions, progress for long jobs. No blank screens; preserve layout.

# 33 — ERROR STATES
Actionable: what happened, what the user can do, retry, reference/request ID, support path. Never raw stack traces.

# 34 — SUCCESS STATES
Obvious confirmations; toast for simple, full success state for major workflows.

# 35 — OFFLINE / NETWORK STATES
Handle connection loss, API timeout, provider unavailable, server unavailable, partial loading. Do not leave controls silently frozen.

# 36 — ACCESSIBILITY
WCAG 2.2 AA: semantic HTML, keyboard navigation, visible focus, labels, heading hierarchy, accessible dialogs, screen-reader-friendly controls, contrast, reduced motion, logical tab order, no color-only status, accessible errors. Test keyboard-only flows.

# 37 — RESPONSIVE QUALITY
Test widths 360, 390, 430, 768, 1024, 1280, 1440, 1920+. Evaluate navigation, tables, forms, charts, dialogs, buttons, cards, typography, whitespace, touch targets.

# 38 — DESIGN TOKENS
Centralized tokens: Color, Typography, Spacing, Radius, Shadow, Border, Motion, Breakpoints, Z-index, Container. Components use tokens; no magic values.

# 39 — TYPOGRAPHY SYSTEM
Scale: Display, H1, H2, H3, H4, Body Large, Body, Body Small, Caption, Label. Arabic: professional Arabic UI font; test mixed Arabic/English, numerals, punctuation, technical terms.

# 40 — ICON SYSTEM
One consistent icon family; no mixing emoji/outline/filled/3D unless intentional; icons communicate meaning.

# 41 — MOTION SYSTEM
Subtle entrance, hover/focus feedback, drawer/modal/loading transitions, success feedback; respect prefers-reduced-motion; avoid excess.

# 42 — DARK MODE
Designed independently: dark background, elevated surface, borders, text hierarchy, semantic colors, chart colors. Not a simple inversion.

# 43 — MICROINTERACTIONS
Copy API key, copy endpoint, test webhook, save settings, toggle service, create customer, add credits, retry request: every interaction communicates result.

# 44 — TRUST & SECURITY UX
Show security status, verification state, session information, audit trail, timestamps, request IDs, service health, webhook delivery state. Never expose secrets.

# 45 — PERFORMANCE
Optimized assets, lazy loading, code splitting where useful, minimal JS, optimized fonts, efficient queries, pagination, caching, no unnecessary requests, no giant dependencies.

# 46 — FRONTEND ARCHITECTURE
Preferred: Laravel 13, Blade, Livewire, Filament for Admin, Tailwind, Alpine.js, reusable UI components. Do not introduce React/Next.js for trend value. If another stack is used, preserve the same design system and product UX.

# 47 — COMPONENT LIBRARY
AppShell, Sidebar, Topbar, PageHeader, Breadcrumbs, Button, IconButton, Input, Select, Combobox, Tabs, Card, StatCard, DataTable, FilterBar, SearchInput, Badge, StatusBadge, Avatar, Dropdown, Modal, Drawer, Toast, Alert, Banner, EmptyState, ErrorState, Skeleton, Pagination, DateRangePicker, FileUploader, CommandPalette, ActivityFeed, Timeline. Do not duplicate components across pages.

# 48 — COMPONENT API QUALITY
Predictable variants (Button: primary, secondary, outline, ghost, danger, loading, disabled). Components support accessibility, responsive behavior, consistent spacing, loading, disabled, error states.

# 49 — FORMS
Sections, clear labels, help text, validation, sensible defaults, progressive disclosure, sticky actions when useful. Never unnecessarily long single-column forms.

# 50 — FINANCIAL / CREDIT SAFETY
Clear units, explicit currency, clear sign, confirmation for important operations, transaction references, timestamps, status. Never rely on color alone for credit/debit.

# 51 — PRODUCT-LED GROWTH UX
Reduce time-to-value, encourage first successful action, contextual tips, lightweight onboarding, useful upgrade prompts, usage visibility. No dark patterns.

# 52 — CONVERSION DESIGN
Marketing: Problem → Solution → Proof → Capabilities → How it works → Security → CTA. Clear CTA; no meaningless sections.

# 53 — LANDING PAGE QUALITY
Hero communicates in seconds what Uplink is, who it serves, why it matters, what to do next. Real product visuals over stock photos.

# 54 — COPY SYSTEM
Specific, concise, human, credible, action-oriented. Bad: "Unlock the future of communication…". Better: "Send verification codes through one API and monitor every request from one dashboard."

# 55 — SEO
Unique title, meta description, semantic headings, Open Graph, canonical, structured data where appropriate, optimized images, internal links. No keyword stuffing.

# 56 — QUALITY GATE
Visual: generic? hierarchy obvious? spacing consistent? alignment/typography precise? colors restrained? UX: primary action obvious? new user understands quickly? loading/empty/error covered? recovery possible? SaaS: fits shell? tenant context clear? permissions respected? billing/usage implications clear? Responsive: mobile intentional? tables usable? actions accessible? Accessibility: keyboard-only? focus visible? contrast? Engineering: reusable components? logic separated? unnecessary dependencies? unrelated files changed? If no, iterate.

# 57 — NO GENERIC AI UI RULE
Reject: identical cards everywhere, excessive pill buttons, giant gradient hero, random purple/blue AI aesthetic, glassmorphism, excessive rounded rectangles, meaningless charts, decorative icons in every section, huge empty areas, inconsistent spacing.

# 58 — DESIGN REVIEW BEFORE DELIVERY
For every major feature produce internally: UX objective, Information hierarchy, Main interaction, States, Responsive strategy, Accessibility considerations, Reusable components, Potential risks. After implementation verify Desktop, Tablet, Mobile, Keyboard, Loading, Empty, Error, Success, Permission, Network failure.

# 59 — CHANGE CONTROL
Existing production services must not be affected by UI work. Never modify Traefik, Portainer, Nextcloud, Immich, Plex, Emby, Vaultwarden, PostgreSQL unless genuinely required and explicitly approved. No broad refactors merely to make code "cleaner".

# 60 — UPLINK OTP TARGET EXPERIENCE
Customer: Register → Verify → Onboard → Understand services → Create API key → Read docs → Send first request → Monitor OTP → Configure webhook → Track usage → Manage credits → Manage team/security. Admin: View system → Manage customers → Create services → Configure providers → Manage pricing/packages → Monitor OTP traffic → Review transactions → Inspect failures → Review audit logs → Manage security/settings.

# 61 — FINAL COMMANDMENT
Do not build pages. Build a product. Every page part of one system; every component has a reason; every interaction has feedback; every important action has recovery; every responsive state intentional; every role coherent; every decision improves usability, clarity, trust, conversion or efficiency. Deliver a real, scalable, accessible, production-grade SaaS product that users trust.
