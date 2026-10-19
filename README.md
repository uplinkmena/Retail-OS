# Trendora Cloud

منصة تشغيل تجاري متعددة المتاجر والأنشطة: كاشير، مخزون، طلبات من البيت (توصيل واستلام)، عملاء وولاء، موردين ومناديب، مواعيد ودور وباقات وصيانة وضمان وتقسيط، كاشير بيكمّل شغل من غير إنترنت، تحليلات وتنبيهات وأتمتة، وواتساب — بمحرك واحد وقوالب نشاط وخصائص تتفعّل لكل متجر من غير كود.

- **Live (LAN / tailnet):** https://trendora.uplink — store staff at `/login`, UPLINK team at `/platform/login`
- **On a shop's own machine:** `deploy/onprem` — app + PostgreSQL + redis in Docker, one `install.sh`, backups on the same disk, a flash drive and a server elsewhere ([دليل التركيب](deploy/onprem/README.md))
- **Stack:** Node 22 · Fastify 5 · TypeScript · PostgreSQL 16 (RLS) · Redis · Vue 3 · sharp
- **Docs:** [ROADMAP](docs/ROADMAP.md) · [ARCHITECTURE](docs/ARCHITECTURE.md) · [SECURITY](docs/SECURITY.md) · [DESIGN](docs/DESIGN.md) · [DEPLOYMENT](docs/DEPLOYMENT.md) · [GIT_WORKFLOW](docs/GIT_WORKFLOW.md) · [UI/UX spec](docs/UIUX_SPEC.md)

## Develop
```bash
npm install && (cd web && npm install)
npm run typecheck
TEST_DATABASE_URL=postgres://…/trendora_cloud_test npm test   # wipes and rebuilds trendora_cloud_test only
cd web && npm run build
```
On web01 the tools run in containers (see docs/DEPLOYMENT.md).
