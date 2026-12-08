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

/**
 * A presentation given for a missed weekly norm (ТЗ v3 §4, the "No report" flag). The teacher
 * marks it assigned and then done, each with a date; the table shows who already gave one so
 * the turn goes round. Bookkeeping only: nothing is sent to the student or the parents.
 */
@Entity({ name: 'presentations' })
@Index('idx_presentations_student', ['studentId'])
export class Presentation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'uuid', name: 'student_id' })
  studentId!: string;

  @ManyToOne(() => Student, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'student_id' })
  student?: Student;

  /** Monday of the week whose missed norm it is for; null when marked outside the table. */
  @Column({ type: 'date', name: 'week_start', nullable: true })
  weekStart!: string | null;

  /** Local day the presentation was assigned, `YYYY-MM-DD`; null when only "done" was marked. */
  @Column({ type: 'date', name: 'assigned_on', nullable: true })
  assignedOn!: string | null;

  /** Local day it was given; null while it is only assigned. */
  @Column({ type: 'date', name: 'done_on', nullable: true })
  doneOn!: string | null;

  /** Telegram id of the staff member who made the last mark. */
  @Column({ type: 'bigint', name: 'marked_by', transformer: bigintToNumber })
  markedBy!: number;

  @CreateDateColumn({ type: 'timestamptz', name: 'created_at' })
  createdAt!: Date;
}
