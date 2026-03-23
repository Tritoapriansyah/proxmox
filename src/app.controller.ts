import { Controller, Get, Post, Query, Body, HttpStatus, HttpException, All } from '@nestjs/common';
import { ProxmoxService, VmMakeService } from './app.service';

@Controller()
export class AppController {
  constructor(
    private readonly proxmoxService: ProxmoxService,
    private readonly vmMakeService: VmMakeService
  ) {}

  @Get('/getVM')
  async getVM(@Query('id') id: number) {
    try {
      return await this.proxmoxService.getVM(id);
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.NOT_FOUND);
    }
  }

  @Post('/setVM')
  async setVM(@Query('id') id: number, @Body() query: any) {
    try {
      return await this.proxmoxService.setVM(id, query);
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
  }

  @Post('/execVM')
  async execVM(@Query('id') id: number, @Body('cmd') cmd: string) {
    try {
      return await this.proxmoxService.execVM(id, cmd);
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('/execProxmox')
  async execProxmox(@Body('cmd') cmd: string) {
    try {
      return this.proxmoxService.execProxmox(cmd);
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.INTERNAL_SERVER_ERROR);
    }
  }

  @Post('/makeVM')
  async makeVM(@Query() query: any) {
    try {
      return await this.vmMakeService.makeVM(query);
    } catch (error) {
      throw new HttpException(error.message, HttpStatus.BAD_REQUEST);
    }
  }

  @All('*')
  handleNotFound() {
    throw new HttpException('Endpoint not found', HttpStatus.NOT_FOUND);
  }
}
