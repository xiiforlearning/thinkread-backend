import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { bigintToNumber } from '../../common/transformers';
import { Student } from '../students/student.entity';
import { ReportMetrics } from './flag.enums';

/**
 * A text the student wrote in class, in front of the teacher (ТЗ v3 §3.7, "эталон"): the one
 * sample that is certainly his own. Reports are compared with it — a profile of five reports
 * proves nothing when those were not his either, and a newcomer has no profile at all.
 * The teacher types or pastes it; several may be kept, the newest one counts.
 */
@Entity({ name: 'class_samples' })
@Index('idx_class_samples_student', ['studentId', 'writtenOn'])
export class ClassSample {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'student_id' })
  studentId!: string;

  @ManyToOne(() => Student, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'student_id' })
  student?: Student;

  /** The text as written, mistakes included: nothing is corrected. */
  @Column({ type: 'text' })
  text!: string;

  /** Local day it was written in class, `YYYY-MM-DD`. */
  @Column({ type: 'date', name: 'written_on' })
  writtenOn!: string;

  /** Where it comes from ("retelling in class, 15 minutes"); free text of the teacher. */
  @Column({ type: 'varchar', length: 200, nullable: true })
  note!: string | null;

  /** Measured the same way as a report (`v: 3`); null = not measured yet or too short. */
  @Column({ type: 'jsonb', nullable: true })
  metrics!: ReportMetrics | null;

  /** Telegram id of the staff member who added it. */
  @Column({ type: 'bigint', name: 'added_by', transformer: bigintToNumber })
  addedBy!: number;

  /** Taken back by the teacher: kept in the table, not used and not shown. */
  @Column({ type: 'timestamptz', name: 'removed_at', nullable: true })
  removedAt!: Date | null;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
