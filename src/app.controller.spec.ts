import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { ProxmoxService } from './app.service';

describe('AppController', () => {
  let appController: AppController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [ProxmoxService],
    }).compile();

    appController = app.get<AppController>(AppController);
  });
});
