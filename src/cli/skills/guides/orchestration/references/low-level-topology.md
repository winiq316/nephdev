# Low-level topology

```text
NEPHDEV terminal create --worktree active --title <task_name> --command "<agent_command>" --json
NEPHDEV terminal wait --terminal <handle> --for tui-idle --timeout-ms 60000 --json
NEPHDEV orchestration dispatch --task <task_id> --to <handle> --inject
```

To give a Task to a terminal or chat NephDev did not start:

```text
NEPHDEV orchestration worker-start --task <task_id> --terminal <handle> --json
```
