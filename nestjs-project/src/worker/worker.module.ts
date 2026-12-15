import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { configModuleOptions } from '../config/config-module.options';
import { typeOrmModuleOptions } from '../database/typeorm.options';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { VideoProcessingProducer } from '../videos/processing/video-processing.producer';
import { MaintenanceScheduler } from './maintenance/maintenance.scheduler';
import { StaleDraftCleanupService } from './maintenance/stale-draft-cleanup.service';
import { StuckProcessingRequeueService } from './maintenance/stuck-processing-requeue.service';
import { VideoMaintenanceProcessor } from './maintenance/video-maintenance.processor';
import { FfmpegRunner } from './media/ffmpeg.runner';
import { MediaProbeService } from './media/media-probe.service';
import { ThumbnailService } from './media/thumbnail.service';
import { VideoProcessor } from './video.processor';

/**
 * Root module of the worker process: no HTTP server, no controllers, no
 * auth or mail, and no bucket bootstrap (the API owns it).
 */
@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    TypeOrmModule.forRootAsync(typeOrmModuleOptions),
    // Channel and User are the targets of Video's relations; TypeORM needs
    // their metadata loaded even though the worker only writes videos.
    TypeOrmModule.forFeature([Video, Channel, User]),
    QueueModule,
    StorageModule.forWorker(),
  ],
  providers: [
    FfmpegRunner,
    MediaProbeService,
    ThumbnailService,
    VideoProcessor,
    VideoProcessingProducer,
    StaleDraftCleanupService,
    StuckProcessingRequeueService,
    VideoMaintenanceProcessor,
    MaintenanceScheduler,
  ],
})
export class WorkerModule {}
