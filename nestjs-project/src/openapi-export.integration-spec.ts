import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportSpec } from './openapi-export';

describe('exportSpec (integration)', () => {
  let outputPath: string;
  let document: Record<string, unknown>;

  beforeAll(async () => {
    outputPath = join(tmpdir(), `openapi-test-${Date.now()}.json`);
    await exportSpec(outputPath);
    document = JSON.parse(readFileSync(outputPath, 'utf-8')) as Record<
      string,
      unknown
    >;
  }, 30_000);

  it('exports a valid OpenAPI 3.x document', () => {
    expect(document.openapi).toMatch(/^3\./);
  });

  it('sets info.title to "StreamTube API"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.title).toBe('StreamTube API');
  });

  it('sets info.version to "1.0"', () => {
    const info = document.info as Record<string, unknown>;
    expect(info.version).toBe('1.0');
  });

  it('includes access-token Bearer security scheme', () => {
    const components = document.components as Record<string, unknown>;
    const schemes = components.securitySchemes as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemes['access-token']).toMatchObject({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
    });
  });

  it('includes non-empty components.schemas from DTO inference', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<string, unknown>;
    expect(Object.keys(schemas).length).toBeGreaterThan(0);
  });

  it('includes ApiErrorEnvelope schema with expected properties', () => {
    const components = document.components as Record<string, unknown>;
    const schemas = components.schemas as Record<
      string,
      Record<string, unknown>
    >;
    expect(schemas['ApiErrorEnvelope']).toBeDefined();
    const props = schemas['ApiErrorEnvelope'].properties as Record<
      string,
      unknown
    >;
    expect(props).toHaveProperty('statusCode');
    expect(props).toHaveProperty('error');
    expect(props).toHaveProperty('message');
    expect(props).toHaveProperty('code');
  });

  it('has at least one path with a 401 response referencing ApiErrorEnvelope', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const apiErrorRef = '#/components/schemas/ApiErrorEnvelope';

    const hasRef = Object.values(paths).some((methods) =>
      Object.values(methods).some((operation) => {
        const responses = operation.responses as Record<
          string,
          Record<string, unknown>
        >;
        const r401 = responses?.['401'];
        if (!r401) return false;
        const content = r401.content as Record<string, Record<string, unknown>>;
        const jsonContent = content?.['application/json'];
        const schema = jsonContent?.schema as Record<string, unknown>;
        return schema?.['$ref'] === apiErrorRef;
      }),
    );

    expect(hasRef).toBe(true);
  });

  it('protected auth endpoints include access-token security requirement', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const protectedPaths = [
      { path: '/auth/logout', method: 'post' },
      { path: '/auth/me', method: 'get' },
    ];

    for (const { path, method } of protectedPaths) {
      const operation = paths[path]?.[method];
      expect(operation).toBeDefined();
      const security = operation?.security as Array<Record<string, unknown>>;
      expect(security).toBeDefined();
      expect(security.some((req) => 'access-token' in req)).toBe(true);
    }
  });

  it('all auth endpoints have a non-empty summary', () => {
    const paths = document.paths as Record<
      string,
      Record<string, Record<string, unknown>>
    >;
    const authPaths = Object.entries(paths).filter(([p]) =>
      p.startsWith('/auth/'),
    );

    expect(authPaths.length).toBeGreaterThan(0);

    for (const [, methods] of authPaths) {
      for (const operation of Object.values(methods)) {
        expect(typeof operation.summary).toBe('string');
        expect((operation.summary as string).length).toBeGreaterThan(0);
      }
    }
  });

  describe('/videos operations', () => {
    type Operation = {
      description?: string;
      responses: Record<
        string,
        { content?: Record<string, { schema?: { $ref?: string } }> }
      >;
    };

    /** Status codes per operation, as listed in the phase 03 API Contracts. */
    const VIDEO_OPERATIONS: [string, string, string[]][] = [
      ['post', '/videos', ['201', '400', '401', '415']],
      [
        'post',
        '/videos/{id}/upload/parts',
        ['200', '400', '401', '404', '409'],
      ],
      ['get', '/videos/{id}/upload/parts', ['200', '401', '404', '409']],
      [
        'post',
        '/videos/{id}/upload/complete',
        ['202', '400', '401', '404', '409', '422'],
      ],
      ['get', '/videos/{id}', ['200', '404']],
      ['get', '/videos/{id}/playback-url', ['200', '404']],
      ['get', '/videos/{id}/download-url', ['200', '404']],
      ['get', '/videos/{id}/status', ['200', '401', '404']],
      ['post', '/videos/{id}/reprocess', ['202', '401', '404', '409']],
    ];

    const operation = (method: string, path: string): Operation => {
      const paths = document.paths as Record<string, Record<string, Operation>>;
      return paths[path]?.[method];
    };

    it.each(VIDEO_OPERATIONS)(
      'documents %s %s with its contract status codes',
      (method, path, statuses) => {
        const op = operation(method, path);

        expect(op).toBeDefined();
        expect(Object.keys(op.responses).sort()).toEqual([...statuses].sort());
      },
    );

    it.each(VIDEO_OPERATIONS)(
      'documents every error of %s %s with the error envelope',
      (method, path) => {
        const errors = Object.entries(operation(method, path).responses).filter(
          ([status]) => Number(status) >= 400,
        );

        expect(errors.length).toBeGreaterThan(0);
        for (const [, response] of errors) {
          expect(response.content?.['application/json']?.schema?.$ref).toBe(
            '#/components/schemas/ApiErrorEnvelope',
          );
        }
      },
    );

    it('states in POST /videos that HEVC is not accepted', () => {
      expect(operation('post', '/videos').description).toMatch(
        /HEVC \(H\.265\) is not accepted/,
      );
    });
  });
});
