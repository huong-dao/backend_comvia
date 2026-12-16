import { Module } from '@nestjs/common';
import {
  AdminFeedbackController,
  FeedbackController,
  PublicFeedbackController,
} from './feedback.controller';
import { FeedbackService } from './feedback.service';

@Module({
  controllers: [
    FeedbackController,
    AdminFeedbackController,
    PublicFeedbackController,
  ],
  providers: [FeedbackService],
})
export class FeedbackModule {}
