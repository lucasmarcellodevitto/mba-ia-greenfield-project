import { ModulesContainer } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { StorageBootstrapService } from '../storage/storage-bootstrap.service';
import { StorageService } from '../storage/storage.service';
import { Video } from '../videos/entities/video.entity';
import { WorkerModule } from './worker.module';

describe('WorkerModule', () => {
  let module: TestingModule;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();
  }, 30000);

  afterAll(async () => {
    await module.close();
  });

  it('should resolve the video repository and StorageService', () => {
    expect(module.get(getRepositoryToken(Video))).toBeDefined();
    expect(module.get(StorageService)).toBeInstanceOf(StorageService);
  });

  it('should not register StorageBootstrapService', () => {
    expect(() => module.get(StorageBootstrapService)).toThrow();
  });

  it('should not load HTTP-only modules or any controller', () => {
    const modules = [...module.get(ModulesContainer).values()];
    const names = modules.map((m) => m.metatype.name);

    expect(names).toContain('WorkerModule');
    expect(names.filter((n) => /^(Auth|Mail|Videos)Module$/.test(n))).toEqual(
      [],
    );
    expect(modules.every((m) => m.controllers.size === 0)).toBe(true);
  });
});
