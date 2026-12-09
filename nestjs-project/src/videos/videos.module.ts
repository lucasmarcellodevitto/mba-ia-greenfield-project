import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { Video } from './entities/video.entity';
import { VideoProcessingProducer } from './processing/video-processing.producer';
import { VideoAccessService } from './video-access.service';
import { VideoLifecycleService } from './video-lifecycle.service';
import { VideoMediaService } from './video-media.service';
import { VideoUploadService } from './video-upload.service';
import { VideosController } from './videos.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    ChannelsModule,
    StorageModule.forApi(),
    QueueModule,
  ],
  controllers: [VideosController],
  providers: [
    VideoAccessService,
    VideoLifecycleService,
    VideoMediaService,
    VideoUploadService,
    VideoProcessingProducer,
  ],
})
export class VideosModule {}
