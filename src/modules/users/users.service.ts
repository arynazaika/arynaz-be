import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';

import { User } from './user.entity';
import { AppException } from '@/core/errors/app-exception';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  findById(id: string): Promise<User | null> {
    return this.users.findOneBy({ id });
  }

  findByEmail(email: string): Promise<User | null> {
    return this.users.findOneBy({ email });
  }

  create(data: Pick<User, 'email' | 'passwordHash' | 'status'>): Promise<User> {
    return this.users.save(this.users.create(data));
  }

  async updateProfile(
    userId: string,
    patch: { displayName?: string | null },
  ): Promise<User> {
    const user = await this.users.findOneBy({ id: userId });
    if (!user) throw new AppException('not_found', 404);
    if (patch.displayName !== undefined) {
      user.displayName = patch.displayName;
      await this.users.save(user);
    }
    return user;
  }
}
