import React, { createContext, useContext, useState, useEffect } from 'react';
import { storage } from '../utils/storage';

interface FirstLaunchContextType {
  isFirstLaunch: boolean | null;
  resetFirstLaunch: () => Promise<void>;
}

const FirstLaunchContext = createContext<FirstLaunchContextType>({
  isFirstLaunch: null,
  resetFirstLaunch: async () => {},
});

export const FirstLaunchProvider = ({ children }: { children: React.ReactNode }) => {
  const [isFirstLaunch, setIsFirstLaunch] = useState<boolean | null>(null);

  useEffect(() => {
    const checkFirstLaunch = async () => {
      try {
        const hasOpened = await storage.getItemAsync('HAS_OPENED_BEFORE');

        if (hasOpened === null) {
          setIsFirstLaunch(true);
          await storage.setItemAsync('HAS_OPENED_BEFORE', 'true');
        } else {
          setIsFirstLaunch(false);
        }
      } catch (e) {
        setIsFirstLaunch(false);
      }
    };

    checkFirstLaunch();
  }, []);

  const resetFirstLaunch = async () => {
    await storage.deleteItemAsync('HAS_OPENED_BEFORE');
    setIsFirstLaunch(true);
  };

  return (
    <FirstLaunchContext.Provider value={{ isFirstLaunch, resetFirstLaunch }}>
      {children}
    </FirstLaunchContext.Provider>
  );
};

export const useFirstLaunch = () => useContext(FirstLaunchContext);