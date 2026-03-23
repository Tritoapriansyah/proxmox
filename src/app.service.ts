import { Injectable } from '@nestjs/common';
import { execSync } from 'child_process';

@Injectable()
export class ProxmoxService {
  private NODE = 'proxmox';
  private POLL = 3000;

  private execJSON(cmd: string): any {
    try {
      return JSON.parse(execSync(cmd).toString());
    } catch {
      return null;
    }
  }

  private sleep(ms: number) {
    return new Promise(r => setTimeout(r, ms));
  }

  // =========================
  // GET VM STATUS
  // =========================
  async getVM(id: number) {
    const data = this.execJSON(
      `pvesh get /nodes/${this.NODE}/qemu/${id}/status/current --output-format json`
    );

    if (!data) throw new Error('VM not found');

    // RAM
    const ramTotalMB = Math.round(data.maxmem / 1024 / 1024);
    const ramUsedMB = Math.round(data.mem / 1024 / 1024);
    const ramPercent = ((data.mem / data.maxmem) * 100).toFixed(2);

    // DISK TOTAL (hypervisor)
    const diskTotalGB = Math.round(data.maxdisk / 1024 / 1024 / 1024);

    // NETWORK SPEED
    const netIn1 = data.netin || 0;
    const netOut1 = data.netout || 0;

    await this.sleep(this.POLL);

    const data2 = this.execJSON(
      `pvesh get /nodes/${this.NODE}/qemu/${id}/status/current --output-format json`
    );

    const deltaTime = this.POLL / 1000;
    const download = ((data2.netin - netIn1) * 8 / 1000 / deltaTime).toFixed(2);
    const upload = ((data2.netout - netOut1) * 8 / 1000 / deltaTime).toFixed(2);

    // =========================
    // IP
    // =========================
    let ip = 'unknown';

    const net = this.execJSON(
      `pvesh get /nodes/${this.NODE}/qemu/${id}/agent/network-get-interfaces --output-format json`
    );

    if (net?.result) {
      for (const iface of net.result) {
        for (const addr of iface['ip-addresses'] || []) {
          if (addr['ip-address-type'] === 'ipv4' && addr['ip-address'] !== '127.0.0.1') {
            ip = addr['ip-address'];
            break;
          }
        }
        if (ip !== 'unknown') break;
      }
    }

    // =========================
    // DISK (guest)
    // =========================
    let diskUsedGB: any = 'unknown';
    let diskPercent: any = 'unknown';

    const fs = this.execJSON(
      `pvesh get /nodes/${this.NODE}/qemu/${id}/agent/get-fsinfo --output-format json`
    );

    if (fs?.result) {
      const root = fs.result.find(f => f.mountpoint === '/');

      if (root) {
        const used = root['used-bytes'] ?? root.used_bytes;
        const total = root['total-bytes'] ?? root.total_bytes;

        if (used > 0 && total > 0) {
          diskUsedGB = (used / 1024 / 1024 / 1024).toFixed(1);
          diskPercent = ((used / total) * 100).toFixed(2);
        }
      }
    }

    return {
      state: data.status,
      ip,
      cpus: data.cpus,
      cpu_percent: (data.cpu * 100).toFixed(2),
      ram_percent: ramPercent,
      ram_used_mb: ramUsedMB,
      ram_total_mb: ramTotalMB,
      ram_used_gb: (ramUsedMB / 1024).toFixed(1),
      ram_total_gb: (ramTotalMB / 1024).toFixed(1),
      disk_percent: diskPercent,
      disk_used_gb: diskUsedGB,
      disk_total_gb: diskTotalGB,
      net_in_bytes: data2.netin,
      net_out_bytes: data2.netout,
      upload_kbps: upload,
      download_kbps: download
    };
  }

  // =========================
  // SET VM (power / cpu / ram / password)
  // =========================
  async setVM(id: number, query: any) {
    try {
      if (query.power) {
        const map = {
          start: 'start',
          stop: 'stop',
          restart: 'reboot',
          reboot: 'reboot'
        };

        const action = map[query.power];
        execSync(`pvesh create /nodes/${this.NODE}/qemu/${id}/status/${action}`);
      }

      if (query.ram) {
        const mb = parseInt(query.ram) * 1024;
        execSync(`pvesh set /nodes/${this.NODE}/qemu/${id}/config --memory ${mb}`);
      }

      if (query.cpu) {
        execSync(`pvesh set /nodes/${this.NODE}/qemu/${id}/config --cores ${query.cpu}`);
      }

      if (query.password) {
        execSync(
          `pvesh set /nodes/${this.NODE}/qemu/${id}/config --ciuser root --cipassword "${query.password}"`
        );
      }

      return {
        ok: true,
        message: 'success'
      };
    } catch (e) {
      return {
        ok: false,
        message: e.message
      };
    }
  }

  // =========================
  // EXEC VM
  // =========================
  async execVM(id: number, cmd: string) {
    const execRes = this.execJSON(
      `pvesh create /nodes/${this.NODE}/qemu/${id}/agent/exec --command /bin/bash --command -c --command "${cmd}"`
    );

    const pid = execRes?.pid;
    if (!pid) throw new Error('exec failed');

    for (let i = 0; i < 10; i++) {
      await this.sleep(500);

      const status = this.execJSON(
        `pvesh get /nodes/${this.NODE}/qemu/${id}/agent/exec-status --pid ${pid}`
      );

      if (status?.exited) {
        return status['out-data'] || '';
      }
    }

    return 'timeout';
  }

  // =========================
  // EXEC PROXMOX (host)
  // =========================
  execProxmox(cmd: string) {
    try {
      return execSync(cmd).toString();
    } catch (e) {
      return e.message;
    }
  }
}


@Injectable()
export class VmMakeService {
  private NODE = 'proxmox';
  private STORAGE = 'local-lvm';
  private BRIDGE = 'vmbr0';
  private SNIPPET = 'local:snippets/config.yml';

  // mapping OS → image path
  private OS_MAP: Record<string, string> = {
    'Ubuntu24.04': '/var/lib/vz/template/iso/noble-server-cloudimg-amd64.img'
  };

  private exec(cmd: string) {
    try {
      return execSync(cmd, { stdio: 'pipe' }).toString();
    } catch (e: any) {
      throw new Error(e.stderr?.toString() || e.message);
    }
  }

  async makeVM(query: any) {
    const vmid = Number(query.id);
    const hostname = query.hostname;
    const user = query.user || 'root';
    const pass = query.pass;
    const ram = Number(query.ram);   // GB
    const cpu = Number(query.cpu);
    const disk = Number(query.disknya);
    const os = query.os;

    // =========================
    // VALIDATION
    // =========================
    if (!vmid || !hostname || !ram || !cpu || !disk || !os) {
      throw new Error('parameter kurang lengkap');
    }

    const image = this.OS_MAP[os];
    if (!image) throw new Error('OS tidak didukung');

    this.exec(`test -f ${image}`);

    try {
      this.exec(`qm status ${vmid}`);
      throw new Error(`VM ${vmid} sudah ada`);
    } catch {}

    // =========================
    // CREATE VM
    // =========================
    this.exec(`
      qm create ${vmid}
      --name ${hostname}
      --memory ${ram * 1024}
      --cores ${cpu}
      --net0 virtio,bridge=${this.BRIDGE}
      --scsihw virtio-scsi-single
      --ostype l26
    `);

    // import disk
    this.exec(`qm importdisk ${vmid} ${image} ${this.STORAGE}`);

    const config = this.exec(`qm config ${vmid}`);
    const match = config.match(/unused\d+: (\S+)/);

    if (!match) throw new Error('gagal import disk');

    const volume = match[1];

    this.exec(`qm set ${vmid} --scsi0 ${volume}`);
    this.exec(`qm resize ${vmid} scsi0 ${disk}G`);

    // cloud-init
    this.exec(`qm set ${vmid} --ide2 ${this.STORAGE}:cloudinit`);

    if (pass) {
      this.exec(`
        qm set ${vmid}
        --ciuser ${user}
        --cipassword "${pass}"
      `);
    }

    // pakai snippet
    this.exec(`
      qm set ${vmid}
      --cicustom "vendor=${this.SNIPPET}"
    `);

    // dhcp default
    this.exec(`qm set ${vmid} --ipconfig0 ip=dhcp`);

    // optimization
    this.exec(`
      qm set ${vmid}
      --boot order=scsi0
      --agent enabled=1
      --cpu host
      --onboot 1
    `);

    return {
      ok: true,
      message: `VM ${vmid} (${hostname}) berhasil dibuat`
    };
  }
}