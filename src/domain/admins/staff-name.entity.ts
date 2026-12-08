import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { bigintToNumber } from '../../common/transformers';

/**
 * The Telegram name of a staff member as last seen (group admin list, a message to the bot, a
 * sign-in). A teacher detected from the group admin title has no row in `admins`, so without
 * this the dashboard could only show the numeric id. Grants nothing: access still comes from
 * `admins` and `groups.teacher_telegram_ids`.
 */
@Entity({ name: 'staff_names' })
export class StaffName {
  @PrimaryColumn({
    type: 'bigint',
    name: 'telegram_user_id',
    transformer: bigintToNumber,
  })
  telegramUserId!: number;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @UpdateDateColumn({ type: 'timestamptz', name: 'updated_at' })
  updatedAt!: Date;
}

/** "First Last" from Telegram's fields, trimmed; null when there is nothing to show. */
export function telegramName(user: {
  first_name?: string | null;
  last_name?: string | null;
}): string | null {
  const name = [user.first_name, user.last_name]
    .map((part) => (part ?? '').trim())
    .filter(Boolean)
    .join(' ')
    .slice(0, 120);
  return name || null;
}
