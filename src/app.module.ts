import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { ProxmoxService, VmMakeService } from './app.service';

@Module({
  imports: [],
  controllers: [AppController],
  providers: [ProxmoxService, VmMakeService],
})
export class AppModule {}
