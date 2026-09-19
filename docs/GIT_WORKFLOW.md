# UPLINK Retail OS — Git workflow (mandatory)

Repository: git@github.com:uplinkmena/Retail-OS.git (existing, private). Never create another repository, never force-push, never rewrite history or delete branches unless explicitly instructed.

## Cycle
IMPLEMENT → TEST → REVIEW → COMMIT → PUSH

1. Work on the current development branch (`main` today).
2. After each **major milestone** only (not every small change): `git status`, `git diff`, run build/type-check (`docker build --target build` and `--target web`), run the QA screenshot scripts in `deploy/qa/` when UI changed, fix errors.
3. Inspect changed files; exclude unrelated changes.
4. Commit with a Conventional Commit message: `feat:`, `fix:`, `ui:`, `refactor:`, `security:`, `docs:`, `test:`, `chore:`; body may list the milestone's parts; end with the `Co-Authored-By` trailer used in this repo.
5. `git push origin <current-branch>`.
6. Report: what was implemented, tests performed, commit message, branch, commit hash, push result.

## Safety
- Secrets: the repo is private and the owner accepts project configuration in it when necessary, but never print secrets in responses or commit messages; never change repository visibility.
- Database: preserve data; destructive migrations need explicit approval.
- Do not overwrite existing functionality blindly; do not discard existing user work.
