import { HttpClient, HttpHeaders } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../environments/environment';

export type Role = 'admin' | 'doctor' | 'patient';

export interface User {
  id: number;
  fullName: string;
  email: string;
  role: Role;
  phone?: string | null;
  specialty?: string | null;
  isActive?: boolean | number;
  isTemporarilyUnavailable?: boolean | number;
  unavailabilityReason?: string | null;
  appointmentDurationMinutes?: number;
}

export interface Appointment {
  id: number;
  patientId: number;
  patientName: string;
  doctorId: number;
  doctorName: string;
  specialty: string | null;
  appointmentDate: string;
  startTime: string;
  endTime: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'attended' | 'no_show';
  rescheduleRequired: boolean;
  reason: string | null;
  diagnosis: string | null;
}

export interface AvailabilityBlock {
  id: number;
  doctorId: number;
  doctorName: string;
  blockDate: string;
  startTime: string | null;
  endTime: string | null;
  reason: string | null;
}

export interface Availability {
  id?: number;
  date: string;
  startTime: string;
  endTime: string;
}

export interface Notice {
  id: number;
  type: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = environment.apiUrl;

  private options(): { headers: HttpHeaders; withCredentials: boolean } {
    return { headers: new HttpHeaders(), withCredentials: true };
  }

  login(email: string, password: string): Observable<{ user: User }> {
    return this.http.post<{ user: User }>(`${this.baseUrl}/auth/login`, { email, password });
  }

  logout(): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/auth/logout`, {});
  }

  register(data: { fullName: string; email: string; password: string; phone: string }): Observable<unknown> {
    return this.http.post(`${this.baseUrl}/auth/register`, data);
  }

  me(): Observable<{ user: User }> {
    return this.http.get<{ user: User }>(`${this.baseUrl}/auth/me`, this.options());
  }

  appointments(): Observable<{ appointments: Appointment[] }> {
    return this.http.get<{ appointments: Appointment[] }>(`${this.baseUrl}/appointments`, this.options());
  }

  patientHistory(patientId: number): Observable<{ appointments: Appointment[] }> {
    return this.http.get<{ appointments: Appointment[] }>(
      `${this.baseUrl}/appointments/patients/${patientId}/history`,
      this.options(),
    );
  }

  book(data: Record<string, string | number>): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/appointments`, data, this.options());
  }

  reschedule(id: number, data: Record<string, string | number>): Observable<{ message: string }> {
    return this.http.patch<{ message: string }>(`${this.baseUrl}/appointments/${id}/reschedule`, data, this.options());
  }

  cancel(id: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/appointments/${id}`, this.options());
  }

  complete(id: number): Observable<{ message: string }> {
    return this.http.patch<{ message: string }>(`${this.baseUrl}/appointments/${id}/complete`, {}, this.options());
  }

  confirm(id: number): Observable<{ message: string }> {
    return this.http.patch<{ message: string }>(`${this.baseUrl}/appointments/${id}/confirm`, {}, this.options());
  }

  markNoShow(id: number): Observable<{ message: string }> {
    return this.http.patch<{ message: string }>(`${this.baseUrl}/appointments/${id}/no-show`, {}, this.options());
  }

  saveDiagnosis(id: number, diagnosis: string): Observable<{ message: string }> {
    return this.http.patch<{ message: string }>(`${this.baseUrl}/appointments/${id}/diagnosis`, { diagnosis }, this.options());
  }

  doctors(): Observable<{ doctors: User[] }> {
    return this.http.get<{ doctors: User[] }>(`${this.baseUrl}/availability/doctors`, this.options());
  }

  availability(startDate: string, endDate: string, doctorId?: number): Observable<{ availability: Availability[] }> {
    const params = new URLSearchParams({ startDate, endDate });
    if (doctorId) params.set('doctorId', String(doctorId));
    return this.http.get<{ availability: Availability[] }>(
      `${this.baseUrl}/availability?${params.toString()}`,
      this.options(),
    );
  }

  setDoctorUnavailability(
    doctorId: number,
    isUnavailable: boolean,
    reason = '',
  ): Observable<{ message: string; isUnavailable: boolean; restoredAppointments: number }> {
    return this.http.patch<{ message: string; isUnavailable: boolean; restoredAppointments: number }>(
      `${this.baseUrl}/availability/doctors/${doctorId}/unavailability`,
      { isUnavailable, reason },
      this.options(),
    );
  }

  availableSlots(doctorId: number, date: string, excludeAppointmentId?: number): Observable<{ slots: string[] }> {
    const query = new URLSearchParams({ doctorId: String(doctorId), date });
    if (excludeAppointmentId) query.set('excludeAppointmentId', String(excludeAppointmentId));
    return this.http.get<{ slots: string[] }>(`${this.baseUrl}/availability/slots?${query}`, this.options());
  }

  saveAvailability(
    availability: Availability[],
    startDate: string,
    endDate: string,
    doctorId?: number,
  ): Observable<{ message: string }> {
    return this.http.put<{ message: string }>(
      `${this.baseUrl}/availability`,
      { availability, startDate, endDate, ...(doctorId ? { doctorId } : {}) },
      this.options(),
    );
  }

  availabilityBlocks(doctorId?: number, blockDate?: string): Observable<{ blocks: AvailabilityBlock[] }> {
    const params = new URLSearchParams();
    if (doctorId) params.set('doctorId', String(doctorId));
    if (blockDate) params.set('blockDate', blockDate);
    const queryString = params.toString();
    const query = queryString ? `?${queryString}` : '';
    return this.http.get<{ blocks: AvailabilityBlock[] }>(
      `${this.baseUrl}/availability/blocks${query}`,
      this.options(),
    );
  }

  createAvailabilityBlock(data: {
    doctorId: number;
    blockDate: string;
    reason: string;
    blocks?: Array<{ startTime: string; endTime: string }>;
  }): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/availability/blocks`, data, this.options());
  }

  deleteAvailabilityBlock(id: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/availability/blocks/${id}`, this.options());
  }

  metrics(): Observable<{ metrics: Record<string, number | string | null> }> {
    return this.http.get<{ metrics: Record<string, number | string | null> }>(`${this.baseUrl}/dashboard/metrics`, this.options());
  }

  notifications(): Observable<{ notifications: Notice[] }> {
    return this.http.get<{ notifications: Notice[] }>(`${this.baseUrl}/dashboard/notifications`, this.options());
  }

  markNoticeRead(id: number): Observable<unknown> {
    return this.http.patch(`${this.baseUrl}/dashboard/notifications/${id}/read`, {}, this.options());
  }

  users(): Observable<{ users: User[] }> {
    return this.http.get<{ users: User[] }>(`${this.baseUrl}/users`, this.options());
  }

  createUser(data: Record<string, string | boolean>): Observable<{ message: string }> {
    return this.http.post<{ message: string }>(`${this.baseUrl}/users`, data, this.options());
  }

  updateUser(id: number, data: Record<string, string | boolean>): Observable<{ message: string }> {
    return this.http.put<{ message: string }>(`${this.baseUrl}/users/${id}`, data, this.options());
  }

  deactivateUser(id: number): Observable<{ message: string }> {
    return this.http.delete<{ message: string }>(`${this.baseUrl}/users/${id}`, this.options());
  }

  updateProfile(data: { fullName: string; phone: string }): Observable<{ user: User }> {
    return this.http.patch<{ user: User }>(`${this.baseUrl}/users/me`, data, this.options());
  }
}
