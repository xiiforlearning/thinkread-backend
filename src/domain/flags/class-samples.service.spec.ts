import { Repository } from 'typeorm';
import { ClassSample } from './class-sample.entity';
import { ClassSamplesService } from './class-samples.service';

function sample(over: Partial<ClassSample>): ClassSample {
  return Object.assign(new ClassSample(), {
    id: 'cs',
    studentId: 's1',
    text: 'text',
    writtenOn: '2026-12-01',
    note: null,
    metrics: null,
    removedAt: null,
    ...over,
  });
}

describe('ClassSamplesService (ТЗ v3 §3.7)', () => {
  it('the newest measured sample counts; one too short to measure does not hide it', async () => {
    const rows = [
      sample({ id: 'short', writtenOn: '2026-12-09' }),
      sample({
        id: 'good',
        writtenOn: new Date('2026-12-05T00:00:00Z') as never,
        metrics: { v: 3, words: 120, errorsPer100: 9, advanced: 0 },
      }),
    ];
    const repo = { find: jest.fn().mockResolvedValue(rows) };
    const svc = new ClassSamplesService(repo as unknown as Repository<ClassSample>);
    const latest = await svc.latestFor('s1');
    expect(latest?.id).toBe('good');
    // A driver may hand a Date for a `date` column: always the local day string.
    expect(latest?.writtenOn).toBe('2026-12-05');
    expect((await svc.listFor('s1')).map((s) => s.id)).toEqual(['short', 'good']);
  });

  it('a sample is taken back, not deleted', async () => {
    const repo = { update: jest.fn().mockResolvedValue(undefined) };
    const svc = new ClassSamplesService(repo as unknown as Repository<ClassSample>);
    await svc.remove('cs1');
    expect(repo.update).toHaveBeenCalledWith({ id: 'cs1' }, { removedAt: expect.any(Date) });
  });
});
