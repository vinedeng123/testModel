# git — 仓库安全操作

## 红线（Red Lines）

- 严禁 `git push --force` 到 main / master（除非明确授权）
- 提交前必须 `git status` + `git diff --stat` 自检
- 切勿把 `.env` / `secrets.*` / `credentials.json` add 进去

## 改写历史

- 改写已 push 的 commit：用 `git revert` 而非 `git reset --hard`
- 重命名 author 时同步检查 gitconfig 不一致
