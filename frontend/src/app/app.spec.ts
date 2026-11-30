import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { NEVER, of } from 'rxjs';
import { vi } from 'vitest';
import { App } from './app';
import { ApiService, Appointment } from './core/api.service';

describe('App', () => {
  let httpTesting: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    })
      .compileComponents();
    httpTesting = TestBed.inject(HttpTestingController);
    vi.spyOn(TestBed.inject(ApiService), 'me').mockReturnValue(NEVER);
    vi.spyOn(TestBed.inject(ApiService), 'logout').mockReturnValue(NEVER);
  });

  afterEach(() => {
    httpTesting.verify();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render the sign-in screen', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h2')?.textContent).toContain('Inicia sesión');
  });

  it('restores the current session from the HttpOnly cookie on page load', () => {
    const api = TestBed.inject(ApiService);
    vi.mocked(api.me).mockReturnValue(of({
      user: { id: 8, fullName: 'Paciente', email: 'paciente@example.com', role: 'patient' },
    }));
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    expect(fixture.componentInstance.user?.email).toBe('paciente@example.com');
    for (const request of httpTesting.match(() => true)) {
      if (request.request.url.endsWith('/appointments')) request.flush({ appointments: [] });
      else if (request.request.url.endsWith('/availability/doctors')) request.flush({ doctors: [] });
      else if (request.request.url.endsWith('/dashboard/notifications')) request.flush({ notifications: [] });
      else throw new Error(`Unexpected request during session restore: ${request.request.url}`);
    }
  });

  it('shows the login rejection on screen when the account is inactive', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    app.loginForm = { email: 'doctor@example.com', password: 'secure-password' };

    app.login();
    httpTesting.expectOne('http://localhost:3000/api/auth/login').flush(
      { message: 'Correo o contraseña incorrectos.' },
      { status: 401, statusText: 'Unauthorized' },
    );
    fixture.detectChanges();

    const alert = (fixture.nativeElement as HTMLElement).querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('Correo o contraseña incorrectos.');
    expect(app.user).toBeNull();
  });

  it('treats only pending and confirmed appointments as open', () => {
    const app = TestBed.createComponent(App).componentInstance;
    const appointment = (status: Appointment['status']): Appointment => ({
      id: 1,
      patientId: 2,
      patientName: 'Paciente',
      doctorId: 3,
      doctorName: 'Médico',
      specialty: null,
      appointmentDate: '2026-01-10',
      startTime: '09:00',
      endTime: '09:30',
      status,
      rescheduleRequired: false,
      reason: null,
      diagnosis: null,
    });

    expect(app.isOpenAppointment(appointment('pending'))).toBe(true);
    expect(app.isOpenAppointment(appointment('confirmed'))).toBe(true);
    expect(app.isOpenAppointment(appointment('cancelled'))).toBe(false);
    expect(app.isOpenAppointment(appointment('attended'))).toBe(false);
    expect(app.isOpenAppointment(appointment('no_show'))).toBe(false);
  });

  it('clears private role state and credentials when logging out', () => {
    const app = TestBed.createComponent(App).componentInstance;
    app.setUser({
      id: 1,
      fullName: 'Admin',
      email: 'admin@example.com',
      role: 'admin',
    });
    app.section = 'users';
    app.loginForm = { email: 'admin@example.com', password: 'secret' };
    app.users = [{
      id: 2,
      fullName: 'Paciente',
      email: 'patient@example.com',
      role: 'patient',
    }];
    app.metrics = { patients: 1 };
    app.logout();

    expect(app.user).toBeNull();
    expect(app.section).toBe('dashboard');
    expect(app.users).toEqual([]);
    expect(app.metrics).toEqual({});
    expect(app.loginForm).toEqual({ email: '', password: '' });
    expect(TestBed.inject(ApiService).logout).toHaveBeenCalled();
  });

  it('shows when a patient must choose a new time after a doctor blocks the booked slot', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    app.setUser({
      id: 2,
      fullName: 'Paciente',
      email: 'paciente@example.com',
      role: 'patient',
    });
    app.section = 'appointments';
    app.appointments = [{
      id: 1,
      patientId: 2,
      patientName: 'Paciente',
      doctorId: 3,
      doctorName: 'Médico',
      specialty: null,
      appointmentDate: '2026-12-03',
      startTime: '09:00',
      endTime: '09:30',
      status: 'confirmed',
      rescheduleRequired: true,
      reason: null,
      diagnosis: null,
    }];

    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.textContent).toContain('Elige otro horario para conservar tu cita.');
    expect(compiled.querySelector('button[aria-label="Elegir nuevo horario"]')).toBeTruthy();
  });

  it('loads and saves split availability for actual dates in the selected week', () => {
    const app = TestBed.createComponent(App).componentInstance;
    app.setUser({
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor',
    });
    const scheduleDay = app.weeklySchedule.find((day) => day.date >= app.minDate);
    if (!scheduleDay) throw new Error('The current week must include today.');
    const api = TestBed.inject(ApiService);
    vi.spyOn(api, 'availability').mockReturnValue(of({
      availability: [
        { date: scheduleDay.date, startTime: '13:00', endTime: '14:00' },
        { date: scheduleDay.date, startTime: '18:00', endTime: '20:00' },
      ],
    }));
    const saveAvailability = vi.spyOn(api, 'saveAvailability').mockReturnValue(of({
      message: 'Disponibilidad actualizada.',
    }));

    app.loadAvailability();

    const loadedDay = app.weeklySchedule.find((day) => day.date === scheduleDay.date);
    expect(loadedDay?.startTime).toBe('13:00');
    expect(loadedDay?.endTime).toBe('20:00');
    expect(loadedDay?.slots.filter((slot) => slot.selected).map(({ startTime }) => startTime)).toEqual([
      '13:00', '13:30', '18:00', '18:30', '19:00', '19:30',
    ]);
    app.editAvailability();
    app.saveAvailability();

    expect(saveAvailability).toHaveBeenCalledWith([
      { date: scheduleDay.date, startTime: '13:00', endTime: '14:00' },
      { date: scheduleDay.date, startTime: '18:00', endTime: '20:00' },
    ], app.scheduleWeekStart, app.scheduleWeekEnd, undefined);
  });

  it('marks a future date and groups checked slots after unavailable times are unchecked', () => {
    const app = TestBed.createComponent(App).componentInstance;
    const scheduleDay = app.weeklySchedule.find((day) => day.date >= app.minDate);
    if (!scheduleDay) throw new Error('The current week must include today.');
    const saveAvailability = vi.spyOn(TestBed.inject(ApiService), 'saveAvailability').mockReturnValue(of({
      message: 'Disponibilidad actualizada.',
    }));

    app.toggleScheduleDay(scheduleDay, true);
    expect(scheduleDay.slots.every((slot) => slot.selected)).toBe(true);
    scheduleDay.slots[2].selected = false;
    scheduleDay.slots[3].selected = false;
    app.saveAvailability();

    expect(saveAvailability).toHaveBeenCalledWith([
      { date: scheduleDay.date, startTime: '09:00', endTime: '10:00' },
      { date: scheduleDay.date, startTime: '11:00', endTime: '17:00' },
    ], app.scheduleWeekStart, app.scheduleWeekEnd, undefined);
  });

  it('does not repeat availability in the next week or allow navigating to a past week', () => {
    const app = TestBed.createComponent(App).componentInstance;
    const api = TestBed.inject(ApiService);
    const loadAvailability = vi.spyOn(api, 'availability').mockReturnValue(of({ availability: [] }));
    const currentWeek = app.scheduleWeekStart;

    app.changeScheduleWeek(-1);
    expect(app.scheduleWeekStart).toBe(currentWeek);
    expect(loadAvailability).not.toHaveBeenCalled();

    app.changeScheduleWeek(1);
    expect(app.weeklySchedule.every((day) => !day.enabled)).toBe(true);
    expect(loadAvailability).toHaveBeenCalledWith(
      app.scheduleWeekStart,
      app.scheduleWeekEnd,
      undefined,
    );
  });

  it('lets an administrator mark a doctor temporarily unavailable without deactivating the account', () => {
    const app = TestBed.createComponent(App).componentInstance;
    app.setUser({
      id: 1,
      fullName: 'Admin',
      email: 'admin@example.com',
      role: 'admin',
    });
    const doctor = {
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor' as const,
      isActive: true,
    };
    const api = TestBed.inject(ApiService);
    const setUnavailable = vi.spyOn(api, 'setDoctorUnavailability').mockReturnValue(NEVER);

    app.toggleDoctorUnavailability(doctor);
    app.doctorUnavailabilityReason = 'Emergencia médica';
    app.saveDoctorUnavailability(doctor);

    expect(setUnavailable).toHaveBeenCalledWith(3, true, 'Emergencia médica');
    expect(app.isUserActive(doctor)).toBe(true);
    expect(app.isDoctorTemporarilyUnavailable({ ...doctor, isTemporarilyUnavailable: true })).toBe(true);
  });

  it('requires at least one unavailable slot or an all-day selection when creating a block', () => {
    const app = TestBed.createComponent(App).componentInstance;
    app.setUser({
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor',
    });
    app.blockDraft = {
      blockDate: '2026-12-03',
      reason: '',
      allDay: false,
    };

    app.saveAvailabilityBlock();

    expect(app.error).toContain('Desmarca al menos una franja');
    httpTesting.expectNone('http://localhost:3000/api/availability/blocks');

    const api = TestBed.inject(ApiService);
    vi.spyOn(api, 'createAvailabilityBlock').mockReturnValue(of({ message: 'Bloqueo de agenda creado.' }));
    vi.spyOn(api, 'availabilityBlocks').mockReturnValue(of({ blocks: [] }));
    vi.spyOn(api, 'availability').mockReturnValue(of({ availability: [] }));
    app.doctors = [{
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor',
      appointmentDurationMinutes: 30,
    }];
    app.toggleBlockAllDay(true);
    app.saveAvailabilityBlock();

    expect(api.createAvailabilityBlock).toHaveBeenCalledWith({
      doctorId: 3,
      blockDate: '2026-12-03',
      reason: '',
    });
  });

  it('groups consecutive unchecked slots into separate blocking intervals', () => {
    const app = TestBed.createComponent(App).componentInstance;
    app.setUser({
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor',
    });
    app.blockDraft = { blockDate: '2026-12-03', reason: '', allDay: false };
    app.blockSlots = [
      { startTime: '13:00', endTime: '13:30', selected: false, alreadyBlocked: false },
      { startTime: '13:30', endTime: '14:00', selected: false, alreadyBlocked: false },
      { startTime: '14:00', endTime: '14:30', selected: true, alreadyBlocked: false },
      { startTime: '18:00', endTime: '18:30', selected: false, alreadyBlocked: false },
      { startTime: '18:30', endTime: '19:00', selected: false, alreadyBlocked: false },
    ];
    const api = TestBed.inject(ApiService);
    const createBlock = vi.spyOn(api, 'createAvailabilityBlock').mockReturnValue(of({ message: 'Bloqueos creados.' }));
    vi.spyOn(api, 'availabilityBlocks').mockReturnValue(of({ blocks: [] }));
    vi.spyOn(api, 'availability').mockReturnValue(of({ availability: [] }));
    app.doctors = [{
      id: 3,
      fullName: 'Médico',
      email: 'medico@example.com',
      role: 'doctor',
      appointmentDurationMinutes: 30,
    }];

    app.saveAvailabilityBlock();

    expect(createBlock).toHaveBeenCalledWith({
      doctorId: 3,
      blockDate: '2026-12-03',
      reason: '',
      blocks: [
        { startTime: '13:00', endTime: '14:00' },
        { startTime: '18:00', endTime: '19:00' },
      ],
    });
  });

  it('should show the dashboard after a successful login', () => {
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    const app = fixture.componentInstance;
    app.loginForm = { email: 'admin@example.com', password: 'secure-password' };

    app.login();
    httpTesting.expectOne('http://localhost:3000/api/auth/login').flush({
      user: {
        id: 1,
        fullName: 'Ana Admin',
        email: 'admin@example.com',
        role: 'admin',
      },
    });

    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('h1')?.textContent).toContain('Hola, Ana');

    for (const request of httpTesting.match((request) => request.url !== 'http://localhost:3000/api/auth/login')) {
      if (request.request.url.endsWith('/appointments')) request.flush({ appointments: [] });
      else if (request.request.url.endsWith('/availability/doctors')) request.flush({ doctors: [] });
      else if (request.request.url.endsWith('/dashboard/notifications')) request.flush({ notifications: [] });
      else if (request.request.url.endsWith('/dashboard/metrics')) request.flush({ metrics: {} });
      else if (request.request.url.endsWith('/users')) {
        request.flush({
          users: [
            { id: 2, fullName: 'Paciente activo', email: 'activo@example.com', role: 'patient', isActive: 1 },
            { id: 3, fullName: 'Paciente desactivado', email: 'inactivo@example.com', role: 'patient', isActive: 0 },
          ],
        });
      }
    }

    app.navigate('users');
    fixture.detectChanges();
    const userList = (fixture.nativeElement as HTMLElement).querySelector('.user-list')?.textContent || '';
    expect(userList).toContain('Activo');
    expect(userList).toContain('Desactivado');
    expect(app.isUserActive(app.users[0])).toBe(true);
    expect(app.isUserActive(app.users[1])).toBe(false);
  });
});
