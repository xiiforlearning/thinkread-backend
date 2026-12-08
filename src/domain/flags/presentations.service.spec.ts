import { Presentation } from './presentation.entity';
import { PresentationsService } from './presentations.service';

function make(rows: Partial<Presentation>[] = []): {
  svc: PresentationsService;
  repo: Record<string, jest.Mock>;
  store: Partial<Presentation>[];
} {
  const store = [...rows];
  const repo = {
    findOne: jest.fn(async ({ where }: { where: Partial<Presentation> }) =>
      'studentId' in where
        ? (store.filter((r) => r.studentId === where.studentId && !r.doneOn).pop() ?? null)
        : (store.find((r) => r.id === where.id) ?? null),
    ),
    find: jest.fn(async () => store),
    create: jest.fn((x: Partial<Presentation>) => ({ id: `p${store.length + 1}`, ...x })),
    save: jest.fn(async (x: Partial<Presentation>) => {
      if (!store.includes(x)) store.push(x);
      return x;
    }),
    delete: jest.fn(),
  };
  return { svc: new PresentationsService(repo as never), repo, store };
}

describe('PresentationsService (ТЗ v3 §4, the No report table)', () => {
  it('"assigned" opens a presentation; assigning again only moves its date', async () => {
    const { svc, store } = make();
    await svc.assign('s1', '2026-11-30', '2026-11-23', 7);
    await svc.assign('s1', '2026-12-02', null, 7);
    expect(store).toHaveLength(1);
    expect(store[0]).toMatchObject({
      assignedOn: '2026-12-02',
      weekStart: '2026-11-23',
      doneOn: null,
    });
  });

  it('"done" closes the open one, or records a presentation that was never assigned', async () => {
    const { svc, store } = make();
    await svc.assign('s1', '2026-11-30', null, 7);
    await svc.done('s1', '2026-12-03', null, 8);
    expect(store[0]).toMatchObject({ assignedOn: '2026-11-30', doneOn: '2026-12-03', markedBy: 8 });
    await svc.done('s2', '2026-12-03', null, 8);
    expect(store[1]).toMatchObject({ studentId: 's2', assignedOn: null, doneOn: '2026-12-03' });
  });

  it('sums up per student: the open one, the last done and how many in all', async () => {
    const { svc } = make([
      { id: 'a', studentId: 's1', assignedOn: null, doneOn: '2026-10-10' },
      { id: 'b', studentId: 's1', assignedOn: null, doneOn: '2026-11-12' },
      { id: 'c', studentId: 's1', assignedOn: '2026-12-01', doneOn: null },
      { id: 'd', studentId: 's2', assignedOn: '2026-12-01', doneOn: null },
    ]);
    const sum = await svc.summaryFor(['s1', 's2', 's3']);
    expect(sum.get('s1')).toEqual({
      open: { id: 'c', assignedOn: '2026-12-01' },
      lastDone: { id: 'b', doneOn: '2026-11-12' },
      doneCount: 2,
    });
    expect(sum.get('s2')).toEqual({
      open: { id: 'd', assignedOn: '2026-12-01' },
      lastDone: null,
      doneCount: 0,
    });
    expect(sum.has('s3')).toBe(false);
  });
});
