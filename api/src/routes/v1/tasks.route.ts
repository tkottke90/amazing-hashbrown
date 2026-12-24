import { Router } from 'express';
import type { Request, Response } from 'express';
import { getWorkspaceStore } from '../../services/workspace-store.js';
import type { TaskListFilters, TaskStatus } from '../../services/workspace-store.js';
import { getTaskScheduler } from '../../services/task-scheduler.js';
import { getCronRegistry } from '../../services/cron-registry.js';
import { createProvider } from '../../services/provider-factory.js';
import { getThreadStore } from '../../services/thread-store.js';
import type { Task } from '../../services/workspace-store.js';
import { env } from '../../config/env.js';
import {
  archiveTaskHandler,
  filterHiddenDone,
  moveTaskHandler,
  unarchiveTaskHandler,
  withBoard,
  withBoards,
} from './tasks-board.handlers.js';
import {
  listTasksHandler,
  getTaskHandler,
  createTaskHandler,
  patchTaskHandler,
  deleteTaskHandler,
  getQueueHandler,
  enqueueTaskHandler,
  listTaskRunsHandler,
  generateTaskRunReportHandler,
  cancelTaskHandler,
  pauseTaskHandler,
  takeOverTaskHandler,
  listTaskDependenciesHandler,
  addTaskDependencyHandler,
  removeTaskDependencyHandler,
  generatePlanForNewTaskHandler,
  generatePlanForTaskHandler,
  saveHandOffGuidanceHandler,
} from './tasks.handlers.js';
import { listInboxHandler } from './inbox.handlers.js';
import { asyncRoute } from './async-route.js';

export const tasksRouter = Router();

// Every task a route returns carries its Kanban `board` projection, so a UI
// that swaps a returned task into its list never holds a stale lane.
function boarded(task: Task) {
  return withBoard(getWorkspaceStore(), getThreadStore(), task);
}

// GET /queue must be registered before /:id so it isn't matched as an id param
tasksRouter.get('/queue', (_req: Request, res: Response) => {
  const result = getQueueHandler(getWorkspaceStore());
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

// The Inbox: workspaceless tasks plus every Needs-You Item, each flagged with
// `needsYou`. Registered before /:id so it isn't matched as an id param.
tasksRouter.get('/inbox', (req: Request, res: Response) => {
  const { exclude_hidden_done } = req.query as { exclude_hidden_done?: string };
  res.json(
    listInboxHandler(getWorkspaceStore(), getThreadStore(), {
      doneRetentionDays: env.taskBoard.doneRetentionDays,
      showArchived: exclude_hidden_done === 'false',
    }),
  );
});

tasksRouter.get('/', (req: Request, res: Response) => {
  const { workspace_id, status, exclude_hidden_done } = req.query as {
    workspace_id?: string;
    status?: string;
    exclude_hidden_done?: string;
  };
  const filters: TaskListFilters = {};
  if (workspace_id !== undefined) {
    filters.workspaceId = workspace_id === 'null' ? null : workspace_id;
  }
  if (status !== undefined) {
    filters.status = status as TaskStatus;
  }
  const result = listTasksHandler(getWorkspaceStore(), filters);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  const boardedTasks = withBoards(getWorkspaceStore(), getThreadStore(), result.data);
  // Defaults true: the normal fetch hides both Archived and Aged-Out
  // Done-lane tasks; only an explicit exclude_hidden_done=false (the "Show
  // archived" toggle) reveals them. See the design doc's "Show Archived"
  // and ADR-0031/ADR-0033.
  const excludeHiddenDone = exclude_hidden_done !== 'false';
  res.json(
    excludeHiddenDone
      ? filterHiddenDone(boardedTasks, env.taskBoard.doneRetentionDays)
      : boardedTasks,
  );
});

tasksRouter.post('/', (req: Request, res: Response) => {
  const result = createTaskHandler(getWorkspaceStore(), req.body as Record<string, unknown>);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getCronRegistry().sync(result.data.id);
  res.status(201).json(boarded(result.data));
});

// Bare /generate-plan must be registered before /:id so it isn't matched as
// an id param — same reason /queue is registered ahead of /:id above.
tasksRouter.post(
  '/generate-plan',
  asyncRoute(async (req: Request, res: Response) => {
    const { provider, model: modelName } = req.body as { provider?: string; model?: string };

    let model;
    try {
      model = createProvider(provider, modelName);
    } catch (err) {
      res.status(500).json({
        error: `No provider available: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const result = await generatePlanForNewTaskHandler(
      getWorkspaceStore(),
      model,
      provider,
      modelName,
      req.body as Record<string, unknown>,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(200).json(result.data);
  }),
);

tasksRouter.get('/:id', (req: Request, res: Response) => {
  const result = getTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(boarded(result.data));
});

tasksRouter.patch('/:id', (req: Request, res: Response) => {
  const store = getWorkspaceStore();
  const result = patchTaskHandler(
    store,
    req.params['id'] as string,
    req.body as Record<string, unknown>,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  // The patch may have just enqueued agent work (R14) — wake the scheduler
  // immediately rather than waiting on the next unrelated trigger. Cheap and
  // safe to call unconditionally, even when nothing actually changed.
  getTaskScheduler().wake();
  // A schedule edit, status change or trigger switch — (re-)arm or clear
  // the task's cron timer. A no-op for non-cron tasks.
  getCronRegistry().sync(req.params['id'] as string);
  res.json(boarded(store.getTask(req.params['id'] as string) ?? result.data));
});

tasksRouter.delete('/:id', (req: Request, res: Response) => {
  const result = deleteTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getCronRegistry().sync(req.params['id'] as string);
  res.status(204).end();
});

// A task's run history, newest first. limit/offset page through it.
tasksRouter.get('/:id/runs', (req: Request, res: Response) => {
  const { limit, offset } = req.query as { limit?: string; offset?: string };
  const parse = (v: string | undefined) => {
    const n = v === undefined ? NaN : Number.parseInt(v, 10);
    return Number.isInteger(n) && n >= 0 ? n : undefined;
  };
  const result = listTaskRunsHandler(getWorkspaceStore(), req.params['id'] as string, {
    limit: parse(limit),
    offset: parse(offset),
  });
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

// A Task Run Report covers every run of the task, end to end.
tasksRouter.get(
  '/:id/report',
  asyncRoute(async (req: Request, res: Response) => {
    const result = await generateTaskRunReportHandler(
      getWorkspaceStore(),
      getThreadStore(),
      req.params['id'] as string,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(result.data.html);
  }),
);

tasksRouter.post('/:id/enqueue', (req: Request, res: Response) => {
  const result = enqueueTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  // New work is available — let the (event-driven) scheduler know so it can
  // pick it up immediately rather than waiting on the next unrelated trigger.
  getTaskScheduler().wake();
  getCronRegistry().sync(req.params['id'] as string);
  res.status(201).json(result.data);
});

tasksRouter.post('/:id/cancel', (req: Request, res: Response) => {
  const result = cancelTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getTaskScheduler().wake();
  getCronRegistry().sync(req.params['id'] as string);
  res.status(200).json(result.data ? boarded(result.data) : result.data);
});

tasksRouter.post('/:id/pause', (req: Request, res: Response) => {
  const result = pauseTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getTaskScheduler().wake();
  getCronRegistry().sync(req.params['id'] as string);
  res.status(200).json(result.data ? boarded(result.data) : result.data);
});

tasksRouter.post('/:id/take-over', (req: Request, res: Response) => {
  const result = takeOverTaskHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getTaskScheduler().wake();
  getCronRegistry().sync(req.params['id'] as string);
  res.status(200).json(result.data ? boarded(result.data) : result.data);
});

// Archiving/unarchiving never changes status, trigger or queue state, so
// unlike the routes above it needs no scheduler wake or cron resync.
tasksRouter.post('/:id/archive', (req: Request, res: Response) => {
  const result = archiveTaskHandler(
    getWorkspaceStore(),
    getThreadStore(),
    req.params['id'] as string,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

tasksRouter.post('/:id/unarchive', (req: Request, res: Response) => {
  const result = unarchiveTaskHandler(
    getWorkspaceStore(),
    getThreadStore(),
    req.params['id'] as string,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

// Moves a task to a Kanban lane — see tasks-board.handlers.ts. The move may
// have enqueued, resumed or paused work, or changed a schedule, so it wakes
// the scheduler and re-syncs the task's cron timer like PATCH does.
tasksRouter.post('/:id/move', (req: Request, res: Response) => {
  const id = req.params['id'] as string;
  const result = moveTaskHandler(
    getWorkspaceStore(),
    getThreadStore(),
    id,
    (req.body ?? {}) as Record<string, unknown>,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  getTaskScheduler().wake();
  getCronRegistry().sync(id);
  res.status(200).json(result.data);
});

tasksRouter.get('/:id/dependencies', (req: Request, res: Response) => {
  const result = listTaskDependenciesHandler(getWorkspaceStore(), req.params['id'] as string);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

tasksRouter.post('/:id/dependencies', (req: Request, res: Response) => {
  const result = addTaskDependencyHandler(
    getWorkspaceStore(),
    req.params['id'] as string,
    req.body as Record<string, unknown>,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.status(201).json(result.data);
});

tasksRouter.delete('/:id/dependencies/:dependencyId', (req: Request, res: Response) => {
  const dependencyId = Number(req.params['dependencyId']);
  if (!Number.isInteger(dependencyId)) {
    res.status(400).json({ error: 'dependencyId must be an integer' });
    return;
  }
  const result = removeTaskDependencyHandler(
    getWorkspaceStore(),
    req.params['id'] as string,
    dependencyId,
  );
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  // Removing a dependency may have just made the task ready/enqueued (see
  // removeTaskDependencyHandler) — wake the scheduler immediately rather
  // than waiting on the next unrelated trigger, same as the PATCH route.
  getTaskScheduler().wake();
  res.status(204).end();
});

tasksRouter.post(
  '/:id/generate-plan',
  asyncRoute(async (req: Request, res: Response) => {
    const { id } = req.params as { id: string };
    const { provider, model: modelName } = req.body as { provider?: string; model?: string };

    let model;
    try {
      model = createProvider(provider, modelName);
    } catch (err) {
      res.status(500).json({
        error: `No provider available: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const result = await generatePlanForTaskHandler(
      getWorkspaceStore(),
      model,
      provider,
      modelName,
      id,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(200).json(result.data);
  }),
);

// Never changes status, trigger or queue state (ADR-0057) — like archive/
// unarchive above, no scheduler wake or cron resync needed.
tasksRouter.post(
  '/:id/hand-off-guidance',
  asyncRoute(async (req: Request, res: Response) => {
    const { id } = req.params as { id: string };
    const {
      provider,
      model: modelName,
      guidance,
    } = req.body as {
      provider?: string;
      model?: string;
      guidance?: unknown;
    };

    let model;
    try {
      model = createProvider(provider, modelName);
    } catch (err) {
      res.status(500).json({
        error: `No provider available: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }

    const result = await saveHandOffGuidanceHandler(
      getWorkspaceStore(),
      model,
      provider,
      modelName,
      id,
      guidance,
    );
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }
    res.status(200).json(boarded(result.data));
  }),
);
