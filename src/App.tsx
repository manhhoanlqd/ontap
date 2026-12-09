import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_TEACHER_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import { Course, UserProfile } from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LoginView, OnboardingForm } from './components/LoginView';
import { StudentPortal } from './components/student/StudentPortal';
import { TeacherPortal } from './components/teacher/TeacherPortal';

function AppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [isTeacher, setIsTeacher] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState('');
  const [savingOnboarding, setSavingOnboarding] = useState(false);
  const [onboardingError, setOnboardingError] = useState('');

  const [courses, setCourses] = useState<Course[]>([]);
  const [viewMode, setViewMode] = useState<'teacher' | 'student'>('student');

  const loadCourses = useCallback(async (teacherFlag: boolean) => {
    try {
      const q = teacherFlag
        ? query(collection(db, 'courses'), limit(50))
        : query(collection(db, 'courses'), where('published', '==', true), limit(50));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<Course, 'id'>) }))
        .sort((a, b) => (b.updatedAt?.toMillis?.() || 0) - (a.updatedAt?.toMillis?.() || 0));
      setCourses(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'courses');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthError('');
      if (!user) {
        setIsTeacher(false);
        setProfile(null);
        setCourses([]);
        setAuthReady(true);
        return;
      }

      setLoadingProfile(true);
      try {
        // Check Teacher/Admin privilege cleanly
        const isBootstrapped =
          Boolean(user.emailVerified) &&
          (user.email || '').toLowerCase() === BOOTSTRAPPED_TEACHER_EMAIL.toLowerCase();
        let hasAdminDoc = false;
        if (!isBootstrapped) {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', user.uid));
            hasAdminDoc = adminSnap.exists();
          } catch {
            hasAdminDoc = false;
          }
        }
        const teacherRole = isBootstrapped || hasAdminDoc;
        setIsTeacher(teacherRole);
        setViewMode(teacherRole ? 'teacher' : 'student');

        // Load user profile
        const profSnap = await getDoc(doc(db, 'users', user.uid));
        if (profSnap.exists()) {
          setProfile(profSnap.data() as UserProfile);
        } else {
          setProfile(null);
        }

        await loadCourses(teacherRole);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      } finally {
        setLoadingProfile(false);
        setAuthReady(true);
      }
    });
    return unsub;
  }, [loadCourses]);

  const handleGoogleSignIn = async () => {
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError('Không thể đăng nhập bằng Google. Vui lòng thử lại.');
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleCompleteOnboarding = async (data: {
    fullName: string;
    className: string;
    studentCode: string;
  }) => {
    if (!firebaseUser) return;
    setSavingOnboarding(true);
    setOnboardingError('');
    try {
      const newProfilePayload = {
        uid: firebaseUser.uid,
        studentCode: data.studentCode.slice(0, 40),
        fullName: data.fullName.slice(0, 120),
        className: data.className.slice(0, 40),
        email: (firebaseUser.email || '').slice(0, 200),
        role: isTeacher ? ('teacher' as const) : ('student' as const),
        totalPoints: 0,
        totalAttempted: 0,
        totalCorrect: 0,
        badges: [],
        completedTopicIds: [],
        completedProblemTypeIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'users', firebaseUser.uid), newProfilePayload);
      const savedSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
      if (savedSnap.exists()) {
        setProfile(savedSnap.data() as UserProfile);
      }
    } catch (err) {
      setOnboardingError('Không thể lưu hồ sơ. Vui lòng kiểm tra thông tin và thử lại.');
      handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}`);
    } finally {
      setSavingOnboarding(false);
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
  };

  if (!authReady || loadingProfile) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#1D4ED8] border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-medium text-slate-600">
            Đang tải hệ thống ÔN TẬP THÔNG MINH – THCS LÊ QUÝ ĐÔN...
          </p>
        </div>
      </div>
    );
  }

  if (!firebaseUser) {
    return (
      <LoginView
        onGoogleSignIn={handleGoogleSignIn}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  if (!profile) {
    return (
      <OnboardingForm
        user={firebaseUser}
        isTeacherAccount={isTeacher}
        onComplete={handleCompleteOnboarding}
        saving={savingOnboarding}
        error={onboardingError}
      />
    );
  }

  if (isTeacher && viewMode === 'teacher') {
    return (
      <TeacherPortal
        profile={profile}
        courses={courses}
        onRefreshCourses={() => loadCourses(true)}
        onSwitchToStudent={() => setViewMode('student')}
        onSignOut={handleSignOut}
      />
    );
  }

  return (
    <StudentPortal
      profile={profile}
      isTeacher={isTeacher}
      courses={isTeacher ? courses : courses.filter((c) => c.published)}
      onProfileUpdated={(updated) => setProfile(updated)}
      onSwitchToTeacher={isTeacher ? () => setViewMode('teacher') : undefined}
      onSignOut={handleSignOut}
    />
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppShell />
    </ErrorBoundary>
  );
}
