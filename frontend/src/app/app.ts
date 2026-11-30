import { CommonModule, registerLocaleData } from '@angular/common';
import localeEs from '@angular/common/locales/es';
import { HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectorRef, Component, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { catchError, forkJoin, map, of } from 'rxjs';
import {
  ApiService,
  Appointment,
  Availability,
  AvailabilityBlock,
  Notice,
  Role,
  User,
} from './core/api.service';

registerLocaleData(localeEs);

type Section = 'dashboard' | 'appointments' | 'users' | 'availability' | 'profile' | 'notifications';

interface ScheduleDay {
  dayOfWeek: number;
  date: string;
  enabled: boolean;
  startTime: string;
  endTime: string;
  slots: ScheduleSlot[];
}

interface TimeRange {
  startTime: string;
  endTime: string;
}

interface ScheduleSlot extends TimeRange {
  selected: boolean;
  blocked: boolean;
}

interface BlockSlot extends TimeRange {
  selected: boolean;
  alreadyBlocked: boolean;
}

interface BookingDay {
  date: string;
  slots: TimeRange[];
  loading?: boolean;
  failed?: boolean;
}

@Component({
  imports: [
    CommonModule,
    FormsModule,
    MatButtonModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatSelectModule,
  ],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App implements OnInit {
  private readonly api = inject(ApiService);
  private readonly changeDetector = inject(ChangeDetectorRef);
  readonly weekdays = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  readonly today = new Date();
  readonly minDate = [
    this.today.getFullYear(),
    String(this.today.getMonth() + 1).padStart(2, '0'),
    String(this.today.getDate()).padStart(2, '0'),
  ].join('-');
  scheduleWeekStart = this.getWeekStart(this.minDate);

  user: User | null = null;
  section: Section = 'dashboard';
  authMode: 'login' | 'register' = 'login';
  busy = false;
  message = '';
  error = '';
  loginForm = { email: '', password: '' };
  registerForm = { fullName: '', email: '', password: '', phone: '' };
  appointments: Appointment[] = [];
  patientHistory: Appointment[] = [];
  patientHistoryAppointmentId: number | null = null;
  availableSlots: string[] = [];
  doctors: User[] = [];
  users: User[] = [];
  notices: Notice[] = [];
  metrics: Record<string, number | string | null> = {};
  unreadCount = 0;
  appointmentFormOpen = false;
  editingAppointmentId: number | null = null;
  appointmentDraft = { doctorId: 0, patientId: 0, appointmentDate: '', startTime: '09:00', reason: '' };
  appointmentWeekStart = this.getWeekStart(this.minDate);
  appointmentWeek: BookingDay[] = [];
  appointmentAvailabilityLoading = false;
  private appointmentAvailabilityRequestId = 0;
  diagnosisId: number | null = null;
  diagnosisDraft = '';
  userFormOpen = false;
  editingUserId: number | null = null;
  userDraft = { fullName: '', email: '', password: '', role: 'patient' as Role, phone: '', specialty: '' };
  profileDraft = { fullName: '', phone: '' };
  private notificationRefresh: ReturnType<typeof setInterval> | null = null;
  scheduleDoctorId = 0;
  availabilityLocked = false;
  doctorUnavailabilityDraftId: number | null = null;
  doctorUnavailabilityReason = '';
  availabilityBlocks: AvailabilityBlock[] = [];
  blockDraft = { blockDate: '', reason: '', allDay: false };
  blockSlots: BlockSlot[] = [];
  blockHasConfiguredAvailability = false;
  blockManualStartTime = '09:00';
  blockManualEndTime = '17:00';
  private blockAvailabilityRanges: TimeRange[] = [];
  private blockDateEntries: AvailabilityBlock[] = [];
  private blockSlotDuration = 30;
  private blockSlotsRequestId = 0;
  weeklySchedule: ScheduleDay[] = this.createScheduleWeek(this.scheduleWeekStart);

  get scheduleWeekEnd(): string {
    return this.addDays(this.scheduleWeekStart, 6);
  }

  get appointmentWeekEnd(): string {
    return this.addDays(this.appointmentWeekStart, 6);
  }

  get appointmentWeekLabel(): string {
    return `${this.formatScheduleDate(this.appointmentWeekStart)} – ${this.formatScheduleDate(this.appointmentWeekEnd)}`;
  }

  get scheduleWeekLabel(): string {
    return `${this.formatScheduleDate(this.scheduleWeekStart)} – ${this.formatScheduleDate(this.scheduleWeekEnd)}`;
  }

  get canGoToPreviousScheduleWeek(): boolean {
    return this.scheduleWeekStart > this.getWeekStart(this.minDate);
  }

  ngOnInit(): void {
    this.api.me().subscribe({
      next: ({ user }) => {
        this.setUser(user);
        this.loadData();
      },
      error: () => undefined,
    });
  }

  get isAdmin(): boolean {
    return this.user?.role === 'admin';
  }

  get isDoctor(): boolean {
    return this.user?.role === 'doctor';
  }

  get isStaff(): boolean {
    return this.isAdmin || this.isDoctor;
  }

  get upcomingAppointments(): Appointment[] {
    return this.appointments
      .filter((appointment) => this.isOpenAppointment(appointment))
      .sort((a, b) => `${a.appointmentDate} ${a.startTime}`.localeCompare(`${b.appointmentDate} ${b.startTime}`));
  }

  setUser(user: User): void {
    this.user = user;
    this.profileDraft = { fullName: user.fullName, phone: user.phone || '' };
    this.refreshView();
  }

  login(): void {
    this.clearFeedback();
    this.busy = true;
    this.api.login(this.loginForm.email, this.loginForm.password).subscribe({
      next: ({ user }) => {
        this.setUser(user);
        this.busy = false;
        this.loadData();
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  register(): void {
    this.clearFeedback();
    if (!this.validatePeruvianPhone(this.registerForm.phone)) return;
    this.busy = true;
    this.api.register(this.registerForm).subscribe({
      next: () => {
        this.api.login(this.registerForm.email, this.registerForm.password).subscribe({
          next: ({ user }) => {
            this.setUser(user);
            this.busy = false;
            this.loadData();
          },
          error: (error: unknown) => this.fail(error),
        });
      },
      error: (error: unknown) => this.fail(error),
    });
  }

  logout(): void {
    this.api.logout().subscribe({ error: () => undefined });
    if (this.notificationRefresh) clearInterval(this.notificationRefresh);
    this.notificationRefresh = null;
    this.user = null;
    this.section = 'dashboard';
    this.loginForm = { email: '', password: '' };
    this.registerForm = { fullName: '', email: '', password: '', phone: '' };
    this.appointmentDraft = { doctorId: 0, patientId: 0, appointmentDate: '', startTime: '09:00', reason: '' };
    this.editingAppointmentId = null;
    this.appointmentFormOpen = false;
    this.diagnosisId = null;
    this.diagnosisDraft = '';
    this.userDraft = { fullName: '', email: '', password: '', role: 'patient', phone: '', specialty: '' };
    this.editingUserId = null;
    this.userFormOpen = false;
    this.profileDraft = { fullName: '', phone: '' };
    this.appointments = [];
    this.patientHistory = [];
    this.patientHistoryAppointmentId = null;
    this.availableSlots = [];
    this.doctors = [];
    this.users = [];
    this.notices = [];
    this.metrics = {};
    this.unreadCount = 0;
    this.scheduleDoctorId = 0;
    this.doctorUnavailabilityDraftId = null;
    this.doctorUnavailabilityReason = '';
    this.availabilityBlocks = [];
    this.blockDraft = { blockDate: '', reason: '', allDay: false };
    this.blockSlots = [];
    this.blockSlotsRequestId += 1;
    this.scheduleWeekStart = this.getWeekStart(this.minDate);
    this.weeklySchedule = this.createScheduleWeek(this.scheduleWeekStart);
    this.clearFeedback();
    this.refreshView();
  }

  navigate(section: Section): void {
    this.section = section;
    this.clearFeedback();
    if (section === 'availability' && this.isAdmin && this.scheduleDoctorId) {
      this.loadAvailability(this.scheduleDoctorId);
      this.loadAvailabilityBlocks(this.scheduleDoctorId);
      this.loadBlockSlots();
    } else if (section === 'availability' && this.isDoctor) {
      this.loadAvailability();
      this.loadAvailabilityBlocks();
      this.loadBlockSlots();
    }
    if (section === 'notifications') this.loadNotifications();
  }

  loadData(): void {
    if (!this.notificationRefresh) {
      this.notificationRefresh = setInterval(() => {
        if (this.user) {
          this.loadAppointments();
          this.loadNotifications();
          if (this.user.role === 'patient') this.loadDoctors();
          if (this.isStaff) this.loadDashboardMetrics();
        }
      }, 60_000);
    }
    this.loadAppointments();
    this.loadDoctors();
    this.loadNotifications();
    if (this.isStaff) this.loadDashboardMetrics();
    if (this.isAdmin) this.loadUsers();
    if (this.isDoctor) {
      this.loadAvailability();
      this.loadAvailabilityBlocks();
    }
  }

  private loadAppointments(): void {
    this.api.appointments().subscribe({
      next: ({ appointments }) => {
        this.appointments = appointments;
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  private refreshAppointmentActionData(): void {
    this.loadAppointments();
    this.loadNotifications(true);
    if (this.isStaff) this.loadDashboardMetrics(true);
  }

  private loadDashboardMetrics(silent = false): void {
    this.api.metrics().subscribe({
      next: ({ metrics }) => {
        this.metrics = metrics;
        this.refreshView();
      },
      error: (error: unknown) => {
        if (!silent) this.showError(error);
      },
    });
  }

  openAppointment(appointment?: Appointment): void {
    this.appointmentDraft = appointment
      ? {
          doctorId: appointment.doctorId,
          patientId: appointment.patientId,
          appointmentDate: appointment.appointmentDate,
          startTime: appointment.startTime,
          reason: appointment.reason || '',
        }
      : {
          doctorId: this.doctors.find((doctor) => !this.isDoctorTemporarilyUnavailable(doctor))?.id || 0,
          patientId: 0,
          appointmentDate: '',
          startTime: '09:00',
          reason: '',
        };
    this.editingAppointmentId = appointment?.id || null;
    this.appointmentFormOpen = true;
    this.section = 'appointments';
    this.appointmentWeekStart = this.getWeekStart(appointment?.appointmentDate || this.minDate);
    if (this.user?.role === 'patient' || this.isAdmin) this.loadAppointmentAvailabilityWeek();
    else this.loadAvailableSlots();
  }

  onAppointmentDoctorChange(): void {
    if (this.user?.role === 'patient' || this.isAdmin) {
      this.appointmentDraft.appointmentDate = '';
      this.appointmentDraft.startTime = '';
      this.availableSlots = [];
      this.loadAppointmentAvailabilityWeek();
      return;
    }
    this.loadAvailableSlots();
  }

  changeAppointmentWeek(weekOffset: number): void {
    const nextWeekStart = this.addDays(this.appointmentWeekStart, weekOffset * 7);
    if (nextWeekStart < this.getWeekStart(this.minDate)) return;
    this.appointmentWeekStart = nextWeekStart;
    this.appointmentDraft.appointmentDate = '';
    this.appointmentDraft.startTime = '';
    this.availableSlots = [];
    this.loadAppointmentAvailabilityWeek();
  }

  private loadAppointmentAvailabilityWeek(): void {
    const requestId = ++this.appointmentAvailabilityRequestId;
    const doctorId = this.appointmentDraft.doctorId;
    const doctor = this.doctors.find((item) => item.id === doctorId);
    if (!doctorId || !doctor) {
      this.appointmentWeek = [];
      this.availableSlots = [];
      this.appointmentAvailabilityLoading = false;
      this.refreshView();
      return;
    }

    const days = this.createScheduleWeek(this.appointmentWeekStart);
    const duration = Number(doctor.appointmentDurationMinutes || 30);
    this.appointmentAvailabilityLoading = true;
    let failedDays = 0;
    this.appointmentWeek = days.map((day) => ({ date: day.date, slots: [], loading: true }));
    this.refreshView();
    let pendingDays = days.length;
    for (const day of days) {
      this.api.availableSlots(
        doctorId,
        day.date,
        this.editingAppointmentId || undefined,
      ).pipe(
        map(({ slots }) => ({ slots, failed: false })),
        catchError(() => {
          failedDays += 1;
          return of({ slots: [], failed: true });
        }),
      ).subscribe(({ slots, failed }) => {
        if (requestId !== this.appointmentAvailabilityRequestId) return;
        const daySlots = slots.map((startTime) => ({
          startTime,
          endTime: this.addMinutes(startTime, duration),
        }));
        this.appointmentWeek = this.appointmentWeek.map((item) => item.date === day.date
          ? { ...item, slots: daySlots, loading: false, failed }
          : item);
        if (this.appointmentDraft.appointmentDate === day.date) {
          this.availableSlots = daySlots.map(({ startTime }) => startTime);
          if (!this.availableSlots.includes(this.appointmentDraft.startTime)) {
            this.appointmentDraft.startTime = '';
          }
        }
        pendingDays -= 1;
        if (pendingDays === 0) {
          this.appointmentAvailabilityLoading = false;
          if (failedDays) this.showError('Algunos días no se pudieron cargar. Puedes reintentar desde ese día.');
        }
        this.refreshView();
      });
    }
  }

  retryAppointmentAvailability(): void {
    this.loadAppointmentAvailabilityWeek();
  }

  selectPatientBookingSlot(day: BookingDay, slot: TimeRange): void {
    this.appointmentDraft.appointmentDate = day.date;
    this.appointmentDraft.startTime = slot.startTime;
    this.availableSlots = day.slots.map(({ startTime }) => startTime);
    this.refreshView();
  }

  canGoToPreviousAppointmentWeek(): boolean {
    return this.appointmentWeekStart > this.getWeekStart(this.minDate);
  }

  loadAvailableSlots(): void {
    const { doctorId, appointmentDate } = this.appointmentDraft;
    if (!doctorId || !appointmentDate) {
      this.availableSlots = [];
      return;
    }
    this.api.availableSlots(doctorId, appointmentDate, this.editingAppointmentId || undefined).subscribe({
      next: ({ slots }) => {
        this.availableSlots = slots;
        if (!slots.includes(this.appointmentDraft.startTime)) {
          this.appointmentDraft.startTime = slots[0] || '';
        }
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  saveAppointment(): void {
    this.clearFeedback();
    if (!this.appointmentDraft.doctorId || !this.appointmentDraft.appointmentDate || !this.appointmentDraft.startTime) {
      this.showError('Selecciona el médico, la fecha y un horario disponible.');
      return;
    }
    if (!this.availableSlots.includes(this.appointmentDraft.startTime)) {
      this.showError('El horario seleccionado ya no está disponible. Actualiza la fecha o el horario.');
      return;
    }
    const data: Record<string, string | number> = {
      doctorId: this.appointmentDraft.doctorId,
      appointmentDate: this.appointmentDraft.appointmentDate,
      startTime: this.appointmentDraft.startTime,
      reason: this.appointmentDraft.reason,
    };
    if (this.isAdmin) data['patientId'] = this.appointmentDraft.patientId;
    const request = this.editingAppointmentId
      ? this.api.reschedule(this.editingAppointmentId, data)
      : this.api.book(data);
    request.subscribe({
      next: ({ message }) => {
        this.appointmentFormOpen = false;
        this.showMessage(message);
        this.refreshAppointmentActionData();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  cancelAppointment(appointment: Appointment): void {
    if (!window.confirm(`¿Cancelar la cita con ${appointment.doctorName} del ${this.displayDate(appointment.appointmentDate)}?`)) {
      return;
    }
    const previousStatus = appointment.status;
    appointment.status = 'cancelled';
    this.refreshView();
    this.api.cancel(appointment.id).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.refreshAppointmentActionData();
      },
      error: (error: unknown) => {
        appointment.status = previousStatus;
        this.refreshView();
        this.showError(error);
      },
    });
  }

  completeAppointment(appointment: Appointment): void {
    const previousStatus = appointment.status;
    appointment.status = 'attended';
    this.refreshView();
    this.api.complete(appointment.id).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.loadDashboardMetrics(true);
      },
      error: (error: unknown) => {
        appointment.status = previousStatus;
        this.refreshView();
        this.showError(error);
      },
    });
  }

  confirmAppointment(appointment: Appointment): void {
    const previousStatus = appointment.status;
    appointment.status = 'confirmed';
    this.refreshView();
    this.api.confirm(appointment.id).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.loadNotifications(true);
        this.loadDashboardMetrics(true);
      },
      error: (error: unknown) => {
        appointment.status = previousStatus;
        this.refreshView();
        this.showError(error);
      },
    });
  }

  markNoShow(appointment: Appointment): void {
    const previousStatus = appointment.status;
    appointment.status = 'no_show';
    this.refreshView();
    this.api.markNoShow(appointment.id).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.loadDashboardMetrics(true);
      },
      error: (error: unknown) => {
        appointment.status = previousStatus;
        this.refreshView();
        this.showError(error);
      },
    });
  }

  saveDiagnosis(appointment: Appointment): void {
    if (!this.diagnosisDraft.trim()) {
      this.showError('Escribe el diagnóstico antes de guardarlo.');
      return;
    }
    const diagnosis = this.diagnosisDraft.trim();
    const previousDiagnosis = appointment.diagnosis;
    appointment.diagnosis = diagnosis;
    this.diagnosisId = null;
    this.diagnosisDraft = '';
    this.refreshView();
    this.api.saveDiagnosis(appointment.id, diagnosis).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
      },
      error: (error: unknown) => {
        appointment.diagnosis = previousDiagnosis;
        this.diagnosisId = appointment.id;
        this.diagnosisDraft = diagnosis;
        this.refreshView();
        this.showError(error);
      },
    });
  }

  openUser(user?: User): void {
    this.userDraft = user
      ? {
          fullName: user.fullName,
          email: user.email,
          password: '',
          role: user.role,
          phone: user.phone || '',
          specialty: user.specialty || '',
        }
      : { fullName: '', email: '', password: '', role: 'patient', phone: '', specialty: '' };
    this.editingUserId = user?.id || null;
    this.userFormOpen = true;
  }

  saveUser(): void {
    if (!this.validatePeruvianPhone(this.userDraft.phone)) return;
    const data: Record<string, string | boolean> = {
      fullName: this.userDraft.fullName,
      email: this.userDraft.email,
      role: this.userDraft.role,
      phone: this.userDraft.phone,
      specialty: this.userDraft.specialty,
    };
    if (this.userDraft.password) data['password'] = this.userDraft.password;
    const request = this.editingUserId
      ? this.api.updateUser(this.editingUserId, data)
      : this.api.createUser({ ...data, password: this.userDraft.password });
    request.subscribe({
      next: ({ message }) => {
        this.userFormOpen = false;
        this.showMessage(message);
        this.loadUsers();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  toggleUserStatus(user: User): void {
    const isActive = this.isUserActive(user);
    const action = isActive ? 'desactivar' : 'activar';
    if (!window.confirm(`¿Deseas ${action} la cuenta de ${user.fullName}?`)) return;
    this.api.updateUser(user.id, { isActive: !isActive }).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.loadUsers();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  toggleDoctorUnavailability(user: User): void {
    if (this.isDoctorTemporarilyUnavailable(user)) {
      if (!window.confirm(`¿Marcar a ${user.fullName} como disponible nuevamente?`)) return;
      this.saveDoctorUnavailability(user, false);
      return;
    }
    this.doctorUnavailabilityDraftId = user.id;
    this.doctorUnavailabilityReason = '';
    this.refreshView();
  }

  saveDoctorUnavailability(user: User, isUnavailable = true): void {
    const reason = this.doctorUnavailabilityReason.trim();
    if (isUnavailable && !reason) {
      this.showError('Indica el motivo de la indisponibilidad para informar a los pacientes.');
      return;
    }
    this.api.setDoctorUnavailability(user.id, isUnavailable, reason).subscribe({
      next: ({ message }) => {
        this.doctorUnavailabilityDraftId = null;
        this.doctorUnavailabilityReason = '';
        this.showMessage(message);
        this.refreshAppointmentActionData();
        this.loadDoctors();
        this.loadUsers();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  isDoctorTemporarilyUnavailable(user: User): boolean {
    return user.isTemporarilyUnavailable === true || user.isTemporarilyUnavailable === 1;
  }

  isUserActive(user: User): boolean {
    return user.isActive === true || user.isActive === 1;
  }

  isOpenAppointment(appointment: Appointment): boolean {
    return appointment.status === 'pending' || appointment.status === 'confirmed';
  }

  loadPatientHistory(appointment: Appointment): void {
    if (this.patientHistoryAppointmentId === appointment.id) {
      this.patientHistoryAppointmentId = null;
      this.patientHistory = [];
      return;
    }
    this.api.patientHistory(appointment.patientId).subscribe({
      next: ({ appointments }) => {
        this.patientHistoryAppointmentId = appointment.id;
        this.patientHistory = appointments;
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  saveProfile(): void {
    if (!this.validatePeruvianPhone(this.profileDraft.phone)) return;
    this.api.updateProfile(this.profileDraft).subscribe({
      next: ({ user }) => {
        this.setUser(user);
        this.showMessage('Perfil actualizado.');
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  changeScheduleWeek(weekOffset: number): void {
    const nextWeekStart = this.addDays(this.scheduleWeekStart, weekOffset * 7);
    if (nextWeekStart < this.getWeekStart(this.minDate)) return;
    this.scheduleWeekStart = nextWeekStart;
    this.weeklySchedule = this.createScheduleWeek(nextWeekStart);
    this.clearFeedback();
    this.loadAvailability(this.isAdmin ? this.scheduleDoctorId : undefined);
  }

  isPastScheduleDate(date: string): boolean {
    return date < this.minDate;
  }

  formatScheduleDate(date: string): string {
    return new Intl.DateTimeFormat('es', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  }

  loadAvailability(doctorId?: number): void {
    this.api.availability(this.scheduleWeekStart, this.scheduleWeekEnd, doctorId).subscribe({
      next: ({ availability }) => {
        this.availabilityLocked = availability.length > 0;
        this.weeklySchedule = this.createScheduleWeek(this.scheduleWeekStart).map((day) => {
          const ranges = availability
            .filter((item) => item.date === day.date)
            .map(({ startTime, endTime }) => ({ startTime, endTime }))
            .sort((left, right) => left.startTime.localeCompare(right.startTime));
          const startTime = ranges[0]?.startTime || '09:00';
          const endTime = ranges.reduce(
            (latest, range) => range.endTime > latest ? range.endTime : latest,
            ranges[0]?.endTime || '17:00',
          );
          return {
            ...day,
            enabled: ranges.length > 0,
            startTime,
            endTime,
            slots: this.buildScheduleSlots(startTime, endTime, ranges),
          };
        });
        this.applyScheduleBlocks();
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  loadAvailabilityBlocks(doctorId?: number): void {
    this.api.availabilityBlocks(this.isAdmin ? doctorId || this.scheduleDoctorId : undefined).subscribe({
      next: ({ blocks }) => {
        this.availabilityBlocks = blocks;
        this.applyScheduleBlocks();
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  loadBlockSlots(): void {
    const requestId = ++this.blockSlotsRequestId;
    this.blockSlots = [];
    this.blockHasConfiguredAvailability = false;
    this.blockAvailabilityRanges = [];
    this.blockDateEntries = [];
    const doctorId = this.isAdmin ? this.scheduleDoctorId : this.user?.id;
    const { blockDate } = this.blockDraft;
    if (!doctorId || !blockDate) {
      this.blockSlots = [];
      this.blockHasConfiguredAvailability = false;
      this.refreshView();
      return;
    }

    const doctor = this.doctors.find((item) => item.id === doctorId);
    if (!doctor) {
      this.blockSlots = [];
      this.blockHasConfiguredAvailability = false;
      this.refreshView();
      return;
    }
    const duration = Number(doctor?.appointmentDurationMinutes);
    if (!Number.isInteger(duration) || duration <= 0) {
      this.blockSlots = [];
      this.showError('No se pudo determinar la duración de las citas de este médico.');
      return;
    }

    forkJoin({
      availability: this.api.availability(blockDate, blockDate, doctorId),
      blocks: this.api.availabilityBlocks(doctorId, blockDate),
    }).subscribe({
      next: ({ availability, blocks }) => {
        if (requestId !== this.blockSlotsRequestId) return;
        this.blockHasConfiguredAvailability = availability.availability.length > 0;
        this.blockAvailabilityRanges = availability.availability.map(
          ({ startTime, endTime }) => ({ startTime, endTime }),
        );
        this.blockDateEntries = blocks.blocks.filter((block) => block.blockDate === blockDate);
        this.blockSlotDuration = duration;
        this.refreshBlockSlots();
        this.refreshView();
      },
      error: (error: unknown) => {
        if (requestId === this.blockSlotsRequestId) this.showError(error);
      },
    });
  }

  private refreshBlockSlots(): void {
    const date = this.blockDraft.blockDate;
    const doctorId = this.isAdmin ? this.scheduleDoctorId : this.user?.id;
    const doctor = this.doctors.find((item) => item.id === doctorId);
    const duration = this.blockHasConfiguredAvailability
      ? this.blockSlotDuration
      : Number(doctor?.appointmentDurationMinutes);
    const ranges = this.blockHasConfiguredAvailability
      ? this.blockAvailabilityRanges
      : [{ startTime: this.blockManualStartTime, endTime: this.blockManualEndTime }];
    const toMinutes = (time: string) => {
      const [hours, minutes] = time.split(':').map(Number);
      return hours * 60 + minutes;
    };
    const formatTime = (value: number) => (
      `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`
    );
    if (!date || !Number.isInteger(duration) || duration <= 0) {
      this.blockSlots = [];
      return;
    }
    const previousSelection = new Map(this.blockSlots.map((slot) => [slot.startTime, slot.selected]));
    const now = new Date();
    const currentDate = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, '0'),
      String(now.getDate()).padStart(2, '0'),
    ].join('-');
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    this.blockSlots = ranges.flatMap((range) => {
      if (!this.isValidTime(range.startTime) || !this.isValidTime(range.endTime)
        || range.endTime <= range.startTime) return [];
      const slots: BlockSlot[] = [];
      const start = toMinutes(range.startTime);
      const end = toMinutes(range.endTime);
      for (let slotStart = start; slotStart + duration <= end; slotStart += duration) {
        if (date === currentDate && slotStart <= currentMinutes) continue;
        const startTime = formatTime(slotStart);
        const endTime = formatTime(slotStart + duration);
        const alreadyBlocked = this.blockDateEntries.some((block) => (
          !block.startTime || !block.endTime
            || (startTime < block.endTime && endTime > block.startTime)
        ));
        slots.push({
          startTime,
          endTime,
          selected: alreadyBlocked ? false : previousSelection.get(startTime) ?? true,
          alreadyBlocked,
        });
      }
      return slots;
    }).sort((left, right) => left.startTime.localeCompare(right.startTime));
  }

  selectAllBlockSlots(): void {
    this.blockSlots = this.blockSlots.map((slot) => (
      slot.alreadyBlocked ? slot : { ...slot, selected: true }
    ));
    this.refreshView();
  }

  deselectAllBlockSlots(): void {
    this.blockSlots = this.blockSlots.map((slot) => (
      slot.alreadyBlocked ? slot : { ...slot, selected: false }
    ));
    this.refreshView();
  }

  refreshManualBlockSlots(): void {
    if (this.blockHasConfiguredAvailability) return;
    this.refreshBlockSlots();
    this.refreshView();
  }

  saveAvailabilityBlock(): void {
    const doctorId = this.isAdmin ? this.scheduleDoctorId : this.user?.id;
    if (!doctorId || !this.blockDraft.blockDate) {
      this.showError('Selecciona el médico y la fecha del bloqueo.');
      return;
    }
    const data: {
      doctorId: number;
      blockDate: string;
      reason: string;
      blocks?: TimeRange[];
    } = {
      doctorId,
      blockDate: this.blockDraft.blockDate,
      reason: this.blockDraft.reason,
    };
    if (!this.blockDraft.allDay) {
      const selectedForBlocking = this.blockSlots
        .filter((slot) => !slot.selected && !slot.alreadyBlocked)
        .sort((left, right) => left.startTime.localeCompare(right.startTime));
      if (!selectedForBlocking.length) {
        this.showError('Desmarca al menos una franja o selecciona “Todo el día”.');
        return;
      }
      data.blocks = [];
      for (const slot of selectedForBlocking) {
        const previous = data.blocks[data.blocks.length - 1];
        if (previous?.endTime === slot.startTime) {
          previous.endTime = slot.endTime;
        } else {
          data.blocks.push({ startTime: slot.startTime, endTime: slot.endTime });
        }
      }
    }
    this.api.createAvailabilityBlock(data).subscribe({
      next: ({ message }) => {
        this.blockDraft = { blockDate: this.blockDraft.blockDate, reason: '', allDay: false };
        this.showMessage(message);
        this.loadAvailabilityBlocks(doctorId);
        this.loadBlockSlots();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  toggleBlockAllDay(allDay: boolean): void {
    this.blockDraft.allDay = allDay;
    this.refreshView();
  }

  removeAvailabilityBlock(block: AvailabilityBlock): void {
    if (!window.confirm(`¿Eliminar el bloqueo del ${this.displayDate(block.blockDate)}?`)) return;
    this.api.deleteAvailabilityBlock(block.id).subscribe({
      next: ({ message }) => {
        this.showMessage(message);
        this.loadAvailabilityBlocks(this.isAdmin ? this.scheduleDoctorId : undefined);
        this.loadAvailability(this.isAdmin ? this.scheduleDoctorId : undefined);
        this.loadBlockSlots();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  saveAvailability(): void {
    if (this.availabilityLocked) return;
    this.clearFeedback();
    const availability: Availability[] = [];
    for (const day of this.weeklySchedule.filter((slot) => slot.enabled && slot.date >= this.minDate)) {
      if (!this.isValidTime(day.startTime) || !this.isValidTime(day.endTime) || day.endTime <= day.startTime) {
        this.showError(`Revisa el rango de horas de ${this.formatScheduleDate(day.date)}.`);
        return;
      }
      if (!day.slots.length) {
        this.showError(`No hay franjas de 30 minutos en el rango del ${this.formatScheduleDate(day.date)}.`);
        return;
      }
      const selectedSlots = day.slots.filter((slot) => slot.selected && !slot.blocked);
      for (const slot of selectedSlots) {
        const previous = availability[availability.length - 1];
        if (previous?.date === day.date && previous.endTime === slot.startTime) {
          previous.endTime = slot.endTime;
        } else {
          availability.push({ date: day.date, startTime: slot.startTime, endTime: slot.endTime });
        }
      }
    }
    if (availability.length > 50) {
      this.showError('Puedes configurar hasta 50 intervalos en la semana seleccionada.');
      return;
    }
    this.api.saveAvailability(
      availability,
      this.scheduleWeekStart,
      this.scheduleWeekEnd,
      this.isAdmin ? this.scheduleDoctorId : undefined,
    ).subscribe({
      next: ({ message }) => {
        this.availabilityLocked = true;
        this.showMessage(message);
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  editAvailability(): void {
    this.availabilityLocked = false;
    this.clearFeedback();
    this.refreshView();
  }

  toggleScheduleDay(day: ScheduleDay, enabled: boolean): void {
    if (this.availabilityLocked || this.isPastScheduleDate(day.date)) return;
    day.enabled = enabled;
    day.slots.forEach((slot) => {
      slot.selected = enabled && !slot.blocked;
    });
    this.clearFeedback();
    this.refreshView();
  }

  setScheduleWindow(day: ScheduleDay, field: 'startTime' | 'endTime', value: string): void {
    if (this.availabilityLocked) return;
    day[field] = value;
    const previousSelection = new Map(day.slots.map((slot) => [slot.startTime, slot.selected]));
    day.slots = this.buildScheduleSlots(day.startTime, day.endTime).map((slot) => ({
      ...slot,
      blocked: this.isScheduleSlotBlocked(day.date, slot),
      selected: !this.isScheduleSlotBlocked(day.date, slot)
        && (previousSelection.get(slot.startTime) ?? day.enabled),
    }));
    this.refreshView();
  }

  selectScheduleSlots(day: ScheduleDay, selected: boolean): void {
    if (this.availabilityLocked || this.isPastScheduleDate(day.date)) return;
    day.slots.forEach((slot) => {
      slot.selected = selected && !slot.blocked;
    });
    this.refreshView();
  }

  private buildScheduleSlots(startTime: string, endTime: string, ranges: TimeRange[] = []): ScheduleSlot[] {
    if (!this.isValidTime(startTime) || !this.isValidTime(endTime) || endTime <= startTime) return [];
    const toMinutes = (time: string) => {
      const [hours, minutes] = time.split(':').map(Number);
      return hours * 60 + minutes;
    };
    const formatTime = (minutes: number) => (
      `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    );
    const start = toMinutes(startTime);
    const end = toMinutes(endTime);
    const boundaries = new Set([start, end]);
    for (let time = start + 30; time < end; time += 30) boundaries.add(time);
    for (const range of ranges) {
      for (const time of [toMinutes(range.startTime), toMinutes(range.endTime)]) {
        if (time > start && time < end) boundaries.add(time);
      }
    }

    const orderedBoundaries = [...boundaries].sort((left, right) => left - right);
    return orderedBoundaries.slice(0, -1).map((slotStart, index) => {
      const slotEnd = orderedBoundaries[index + 1];
      const slotStartTime = formatTime(slotStart);
      const slotEndTime = formatTime(slotEnd);
      return {
        startTime: slotStartTime,
        endTime: slotEndTime,
        selected: ranges.some((range) => range.startTime <= slotStartTime && range.endTime >= slotEndTime),
        blocked: false,
      };
    });
  }

  private isScheduleSlotBlocked(date: string, slot: TimeRange): boolean {
    const toMinutes = (time: string) => {
      const [hours, minutes] = time.split(':').map(Number);
      return hours * 60 + minutes;
    };
    return this.availabilityBlocks.some((block) => block.blockDate === date && (
      !block.startTime || !block.endTime
        || (toMinutes(slot.startTime) < toMinutes(block.endTime)
          && toMinutes(slot.endTime) > toMinutes(block.startTime))
    ));
  }

  private applyScheduleBlocks(): void {
    this.weeklySchedule = this.weeklySchedule.map((day) => ({
      ...day,
      slots: day.slots.map((slot) => {
        const blocked = this.isScheduleSlotBlocked(day.date, slot);
        return { ...slot, blocked, selected: blocked ? false : slot.selected };
      }),
    }));
  }

  private isValidTime(time: string): boolean {
    return /^([01]\d|2[0-3]):[0-5]\d$/.test(time);
  }

  private validatePeruvianPhone(phone: string): boolean {
    if (!phone.trim()) {
      this.showError('El teléfono es obligatorio para poder contactar en caso de una reprogramación.');
      return false;
    }
    let normalized = phone.trim().replace(/[\s().-]/g, '');
    if (!/^\+?\d+$/.test(normalized)) return this.invalidPeruvianPhone();
    if (normalized.startsWith('+')) {
      if (!normalized.startsWith('+51')) return this.invalidPeruvianPhone();
      normalized = normalized.slice(3);
    } else if (normalized.startsWith('51') && (normalized.length === 11 || normalized.length === 12)) {
      normalized = normalized.slice(2);
    }
    if (normalized.length === 9 && normalized.startsWith('0')) normalized = normalized.slice(1);
    return /^9\d{8}$/.test(normalized) || /^\d{8}$/.test(normalized)
      ? true
      : this.invalidPeruvianPhone();
  }

  private invalidPeruvianPhone(): false {
    this.showError('Ingresa un teléfono peruano válido: móvil de 9 dígitos o fijo de 8. Puedes incluir +51.');
    return false;
  }

  private createScheduleWeek(startDate: string): ScheduleDay[] {
    return Array.from({ length: 7 }, (_, offset) => {
      const date = this.addDays(startDate, offset);
      return {
        date,
        dayOfWeek: new Date(`${date}T00:00:00Z`).getUTCDay(),
        enabled: false,
        startTime: '09:00',
        endTime: '17:00',
        slots: this.buildScheduleSlots('09:00', '17:00'),
      };
    });
  }

  private getWeekStart(date: string): string {
    const value = new Date(`${date}T00:00:00Z`);
    const daysSinceMonday = (value.getUTCDay() + 6) % 7;
    value.setUTCDate(value.getUTCDate() - daysSinceMonday);
    return value.toISOString().slice(0, 10);
  }

  private addDays(date: string, days: number): string {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
  }

  private addMinutes(time: string, minutes: number): string {
    const [hoursPart, minutesPart] = time.split(':').map(Number);
    const totalMinutes = hoursPart * 60 + minutesPart + minutes;
    return `${String(Math.floor(totalMinutes / 60)).padStart(2, '0')}:${String(totalMinutes % 60).padStart(2, '0')}`;
  }

  markNoticeRead(notice: Notice): void {
    if (notice.isRead) return;
    this.api.markNoticeRead(notice.id).subscribe({
      next: () => {
        notice.isRead = true;
        this.unreadCount = this.notices.filter((item) => !item.isRead).length;
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  metric(key: string): number {
    return Number(this.metrics[key] || 0);
  }

  displayDate(date: string): string {
    return new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' })
      .format(new Date(`${date}T12:00:00`));
  }

  roleLabel(role: Role): string {
    return { admin: 'Administrador', doctor: 'Médico', patient: 'Paciente' }[role];
  }

  statusLabel(status: Appointment['status']): string {
    return {
      pending: 'Pendiente',
      confirmed: 'Confirmada',
      cancelled: 'Cancelada',
      attended: 'Atendida',
      no_show: 'Inasistencia',
    }[status];
  }

  private loadUsers(): void {
    this.api.users().subscribe({
      next: ({ users }) => {
        this.users = users;
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  private loadDoctors(): void {
    this.api.doctors().subscribe({
      next: ({ doctors }) => {
        this.doctors = doctors;
        if (this.isAdmin && !this.scheduleDoctorId && doctors.length) this.scheduleDoctorId = doctors[0].id;
        if (this.section === 'availability' && this.isAdmin && this.scheduleDoctorId) {
          this.loadAvailability(this.scheduleDoctorId);
          this.loadAvailabilityBlocks(this.scheduleDoctorId);
          this.loadBlockSlots();
        } else if (this.section === 'availability' && this.isDoctor) {
          this.loadBlockSlots();
        }
        this.refreshView();
      },
      error: (error: unknown) => this.showError(error),
    });
  }

  private loadNotifications(silent = false): void {
    this.api.notifications().subscribe({
      next: ({ notifications }) => {
        this.notices = notifications;
        this.unreadCount = notifications.filter((notice) => !notice.isRead).length;
        this.refreshView();
      },
      error: (error: unknown) => {
        if (!silent) this.showError(error);
      },
    });
  }

  private fail(error: unknown): void {
    this.busy = false;
    this.showError(error);
  }

  private showError(error: unknown): void {
    this.error = error instanceof HttpErrorResponse
      ? error.error?.message || 'No se pudo conectar con el servidor. Verifica que la API esté activa.'
      : typeof error === 'string'
        ? error
        : 'No se pudo completar la operación.';
    this.message = '';
    this.refreshView();
  }

  private showMessage(message: string): void {
    this.message = message;
    this.error = '';
    this.refreshView();
  }

  private clearFeedback(): void {
    this.message = '';
    this.error = '';
  }

  private refreshView(): void {
    this.changeDetector.markForCheck();
  }
}
