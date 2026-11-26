import { Injectable } from '@nestjs/common';

type Flag = 'routeAudit' | 'rbacSnapshot';

@Injectable()
export class ReadinessService {
  private readonly flags: Record<Flag, boolean> = {
    routeAudit: false,
    rbacSnapshot: false,
  };

  set(flag: Flag, value: boolean) {
    this.flags[flag] = value;
  }

  isReady(): boolean {
    return Object.values(this.flags).every(Boolean);
  }
}
