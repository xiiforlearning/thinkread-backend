import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { ApiModule } from './api.module';

interface Route {
  method: number;
  segments: string[];
  label: string;
}

type ControllerClass = { name: string; prototype: Record<string, unknown> };

const segmentsOf = (...parts: string[]): string[] =>
  parts
    .join('/')
    .split('/')
    .filter((s) => s.length > 0);

/** Every route of the API in the order Nest registers them: controllers, then their methods. */
function routes(): Route[] {
  const controllers = Reflect.getMetadata('controllers', ApiModule) as ControllerClass[];
  const out: Route[] = [];
  for (const controller of controllers) {
    const prefix = Reflect.getMetadata('path', controller) as string;
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === 'constructor' || typeof handler !== 'function') continue;
      const path = Reflect.getMetadata('path', handler) as string | undefined;
      if (path === undefined) continue;
      out.push({
        method: Reflect.getMetadata('method', handler) as number,
        segments: segmentsOf(prefix, path),
        label: `${RequestMethod[Reflect.getMetadata('method', handler) as number]} /${segmentsOf(prefix, path).join('/')} (${controller.name}.${name})`,
      });
    }
  }
  return out;
}

const isParam = (segment: string): boolean => segment.startsWith(':');

/** Would a request for `later` be taken by `earlier`, registered before it? */
function shadows(earlier: Route, later: Route): boolean {
  if (earlier.method !== later.method) return false;
  if (earlier.segments.length !== later.segments.length) return false;
  let viaParam = false;
  for (let i = 0; i < earlier.segments.length; i += 1) {
    const a = earlier.segments[i];
    const b = later.segments[i];
    if (isParam(a)) {
      if (!isParam(b)) viaParam = true;
    } else if (a !== b) {
      return false;
    }
  }
  return viaParam;
}

describe('API routes', () => {
  it('no fixed path is hidden behind an earlier `:param` route', () => {
    const all = routes();
    expect(all.length).toBeGreaterThan(50);
    const hidden: string[] = [];
    all.forEach((later, index) => {
      for (const earlier of all.slice(0, index)) {
        if (shadows(earlier, later)) hidden.push(`${later.label} is taken by ${earlier.label}`);
      }
    });
    // Express answers with the first route that matches: `GET /admin/reports/unmeasured`
    // behind `GET /admin/reports/:id` came back as "uuid is expected".
    expect(hidden).toEqual([]);
  });
});
